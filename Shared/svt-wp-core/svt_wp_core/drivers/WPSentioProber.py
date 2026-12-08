# Shared copy of WPAgent/drivers/WPSentioProber.py at 2a49569b. Keep in step with WPAgent until #414.
import select
import socket
import sys
from sentio_prober_control.Sentio.ProberSentio import SentioProber
#from sentio_prober_control.Sentio import Enumerations -> would then require Enumerations.WorkArea ...
# from sentio_prober_control.Sentio import Enumerations
from sentio_prober_control.Sentio.Enumerations import CameraMountPoint, WorkArea, ChuckXYReference, ChuckZReference, SnapshotType, SnapshotLocation, LoadPosition, DieNumber, SnapshotType, SnapshotLocation
from svt_wp_core.interfaces.WPProberInterface import AbstractProber
from sentio_prober_control.Sentio import Response


class SentioProberImpl(AbstractProber):
    def __init__(self, address):
        self.prober = SentioProber.create_prober("tcpip", address)
        #self.prober.initialize_if_needed()
        self._enable_keepalive()

    def initialize(self):
        self.prober.initialize_if_needed()

    def _socket(self):
        """The library's TCP socket (private attribute of CommunicatorTcpIp), or None."""
        return getattr(self.prober.comm, "_CommunicatorTcpIp__socket", None)

    def _enable_keepalive(self, idle=10, interval=5, count=3):
        """Let the OS notice a dead connection (power cut, cable) within ~25 s.
        Keepalive packets are empty TCP packets: SENTIO never sees them as commands."""
        sock = self._socket()
        if sock is None:
            return
        try:
            if sys.platform == "win32":
                sock.ioctl(socket.SIO_KEEPALIVE_VALS, (1, idle * 1000, interval * 1000))
            else:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                for opt, val in (("TCP_KEEPIDLE", idle), ("TCP_KEEPINTVL", interval), ("TCP_KEEPCNT", count)):
                    if hasattr(socket, opt):
                        sock.setsockopt(socket.IPPROTO_TCP, getattr(socket, opt), val)
        except Exception as e:
            print(f"WARNING - could not enable TCP keepalive: {e}")

    def is_alive(self):
        """
        Connectivity check that sends NOTHING to SENTIO (a command would switch the
        station back to remote mode). Looks at the TCP socket: closed or failed -> False.
        If the socket cannot be reached, assume alive.
        """
        sock = self._socket()
        if sock is None:
            return True
        try:
            readable, _, _ = select.select([sock], [], [], 0)
            if readable:
                # Readable on an idle connection means closed (b"") or an error (raises)
                return len(sock.recv(1, socket.MSG_PEEK)) > 0
            return True
        except Exception:
            return False

    def disconnect(self):
        """
        Close the TCP connection to SENTIO. Sends no command; safe to call twice.

        shutdown() comes first: SENTIO sees the end of the connection at once, and a
        command of another thread that still waits for an answer on this socket wakes
        up with an error (close() alone would leave it waiting).
        """
        sock = self._socket()
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass  # already closed, or the machine is gone
        try:
            disconnect = getattr(getattr(self.prober, "comm", None), "disconnect", None)
            if callable(disconnect):
                disconnect()  # CommunicatorTcpIp closes its socket
        except Exception as e:
            print(f"WARNING - the SENTIO library could not close the connection: {e}")
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass

    def open_project(self, path: str):
        self.prober.open_project(path, restore_heights=True)

    def move_chuck_xy(self, x: float, y: float, position: str):
        reference = None
        if position == "Zero":
            reference = ChuckXYReference.Zero
        elif position == "Relative":
            reference = ChuckXYReference.Relative
        elif position == "Center":
            reference = ChuckXYReference.Center
        return self.prober.move_chuck_xy(reference, x, y)

    def move_chuck_top_left(self, x: float, y: float, position: str):
        reference = ChuckXYReference.Center
        x = 20.0
        y = -15.0
        return self.prober.move_chuck_xy(reference, x, y)

    def move_chuck_top_right(self, x: float, y: float, position: str):
        reference = ChuckXYReference.Center
        x = -20.0
        y = -15.0
        return self.prober.move_chuck_xy(reference, x, y)

    def move_chuck_bottom_left(self, x: float, y: float, position: str):
        reference = ChuckXYReference.Center
        x = 20.0
        y = 15.0
        return self.prober.move_chuck_xy(reference, x, y)

    def move_chuck_bottom_right(self, x: float, y: float, position: str):
        reference = ChuckXYReference.Center
        x = -20.0
        y = 15.0
        return self.prober.move_chuck_xy(reference, x, y)

    def move_chuck_center(self):
        self.prober.send_cmd("move_chuck_center")
        # self.prober.wait_complete(resp.cmd_id())

    def move_chuck_z(self, z: float):
        return self.prober.move_chuck_z(ChuckZReference.Zero, z)

    def set_ptpa(self, enable: bool):
        """Enable or disable PTPA compensation"""
        resp = self.prober.send_cmd(f"vis:compensation:enable Both, {enable}")
        return resp

    def run_ptpa(self):
        resp = self.prober.send_cmd(
            "vis:compensation:start_execute OffAxis, BothWithProbeTips"
        )

        if not resp.ok():
            raise Exception(f"PTPA failed: {resp.message()}")

        self.prober.wait_complete(resp.cmd_id())

    def step_next_die(self):
        return self.prober.map.step_next_die()

    def step_prev_die(self):
        return self.prober.send_cmd("map:step_previous_die")

    def go_to_die(self, col: int, row: int):
        return self.prober.map.step_die(col, row)

    def switch_camera(self, mountPoint: str):
        cam_enum = getattr(CameraMountPoint, mountPoint)
        self.prober.vision.switch_camera(cam_enum)

    def move_chuck_home(self):
        self.prober.move_chuck_home()

    def unload_wafer(self):
        self.prober.move_chuck_load(LoadPosition.Front)

    def local_mode(self):
        self.prober.local_mode()

    def load_wafer(self):
        self.prober.move_chuck_load(LoadPosition.Center)

    def find_home(self):
        self.prober.vision.find_home()

    def align_wafer(self, align_die_col: int, align_die_row: int, subsite: int = 0):
        col, row, sub = self.prober.map.step_die(align_die_col, align_die_row, subsite)
        print(f"Column Index {col}, Row Index {row}, Subsite Index: {sub}")
        # TODO : Have to be tested
        self.prober.vision.align_wafer()

        # reps = self.prober.send_cmd(f"vis:align_wafer")
        # self.prober.wait_complete(reps.cmd_id())

    def go_to_contact(self):
        self.prober.move_chuck_contact()

    def go_to_separation(self):
        self.prober.move_chuck_separation()

    def auto_focus(self):
        """Auto focus on the current position (vis:auto_focus F). Returns the focus
        height in um (higher = wafer surface higher, closer to the needles)."""
        return float(self.prober.vision.auto_focus())

    def get_chuck_z(self):
        """Chuck Z in um, Zero reference (get_chuck_z Zero)."""
        return float(self.prober.get_chuck_z(ChuckZReference.Zero))

    def move_chuck_work_area(self, work_area):
        try:
            work_area_enum = getattr(WorkArea, work_area)
        except AttributeError:
            valid_areas = [e.name for e in WorkArea]
            raise ValueError(
                f"Invalid work area '{work_area}'. Valid options are: {valid_areas}"
            )
        self.prober.move_chuck_work_area(work_area_enum)

    def move_chuck_offaxis_area(self):
        self.prober.move_chuck_work_area(WorkArea.Offaxis)

    def move_chuck_wide(self):
        "Moving to probing area"
        self.prober.move_chuck_work_area(WorkArea.Probing)

    def get_current_index(self):
        resp = self.prober.send_cmd("map:die:get_current_index")

        if hasattr(resp, "message"):
            return resp.message()
        elif hasattr(resp, "data"):
            return resp.data()
        elif hasattr(resp, "value"):
            return resp.value()
        else:
            # Last resort - convert to string
            return str(resp)

    def get_die_size(self):
        """Die size (index size / pitch) of the wafer map: (width, height) in um.
        SENTIO: map:get_index_size"""
        w, h = self.prober.map.get_index_size()
        return float(w), float(h)

    def get_map_axis_orient(self):
        """Axis orientation of the wafer map: "UR", "UL", "DR" or "DL" (map:get_axis_orient)"""
        return self.prober.map.get_axis_orient().toSentioAbbr()

    def get_grid_origin(self):
        """(col, row) of the wafer map grid origin (map:get_grid_origin)"""
        return self.prober.map.get_grid_origin()

    def get_dies_number(self):

        resp = self.prober.map.get_num_dies(DieNumber.Selected)

        if hasattr(resp, "message"):
            return resp.message()
        elif hasattr(resp, "data"):
            return resp.data()
        elif hasattr(resp, "value"):
            return resp.value()
        else:
            # Last resort - convert to string
            return str(resp)

    def get_camera_status(self):
        resp = "doesnt exist"
        return resp

    def set_overtravel(self, overtravelGap: float):
        "Sets overtravel gap for all chuck sites in μm"
        self.prober.send_cmd(f"set_chuck_overtravel_gap {overtravelGap}")

    def enable_overtravel(self, overtravel: bool):
        "overtravel (bool): True to enable, False to disable."
        self.prober.enable_chuck_overtravel(overtravel)

    def get_current_working_area(self):
        response = self.prober.send_cmd("get_chuck_position_hint")
        parts = str(response.message()).split(",")
        position_hint = parts[
            0
        ]  # e.g. "Probing", "FrontLoad", "SideLoad", "OffAxisCamera"

        return str(position_hint)

    def get_chuck_position(self):
        """
        Get current chuck position status.

        Returns exactly "In Contact" or "In Separation".

        Uses the Sentio Python library method:
            self.prober.status.get_prop("Z_Position_Hint", "chuck")

        Returns:
            str: "In Contact" or "In Separation"

        Example:
            >>> prober.get_chuck_position()
            "In Contact"

            >>> prober.get_chuck_position()
            "In Separation"
        """
        try:
            # Query position using Sentio library's status.get_prop() method
            # This sends: "status:get_prop Z_Position_Hint, chuck"
            # Response from Sentio: "0,0,Contact" or "0,0,Separation"
            # Library parses it and returns: "Contact" or "Separation"
            position = self.prober.status.get_prop("Z_Position_Hint", "chuck")

            # Convert to string and clean up
            position_str = str(position).strip()

            # Normalize to lowercase for comparison
            position_lower = position_str.lower()

            # Return formatted status: "In Contact" or "In Separation"
            if "contact" in position_lower:
                return "In Contact"
            elif "separation" in position_lower or "sep" in position_lower:
                return "In Separation"
            else:
                # For any other position (Hover, Lift, Home, Overtravel)
                # Return as-is with "In " prefix
                return f"In {position_str}"

        except Exception as e:
            return f"Error: {str(e)}"

    def get_chuck_xy(self):
        """
        Get current chuck XY position.

        Uses the Sentio Python library method:
            self.prober.get_chuck_xy(ChuckSite.Wafer, ChuckXYReference.Zero)

        Returns:
            tuple[float, float]: (x, y) position in micrometer (Zero reference)
        """
        from sentio_prober_control.Sentio.Enumerations import ChuckSite, ChuckXYReference

        x, y = self.prober.get_chuck_xy(ChuckSite.Wafer, ChuckXYReference.Zero)
        return x, y

    def get_contact_height(self):
        """
        Get current contact height for the wafer chuck site.

        Uses the Sentio Python library method:
            self.prober.get_chuck_site_height(ChuckSite.Wafer)

        Returns:
            float: contact height in micrometer
        """
        from sentio_prober_control.Sentio.Enumerations import ChuckSite

        contact, separation, overtravel_gap, hover_gap = self.prober.get_chuck_site_height(
            ChuckSite.Wafer
        )
        return contact

    def get_overtravel(self):
        """Overtravel (overdrive) gap of the wafer chuck site in um, from
        get_chuck_site_heights Wafer (contact, separation, overtravel gap, hover gap)."""
        from sentio_prober_control.Sentio.Enumerations import ChuckSite

        contact, separation, overtravel_gap, hover_gap = self.prober.get_chuck_site_height(
            ChuckSite.Wafer
        )
        return float(overtravel_gap)

    def set_contact_height(self, height):
        """
        Set ONLY the contact height for the wafer chuck site.

        Uses SENTIO remote command set_chuck_site_heights in its
        "Parameters 1" form (site, position, value):

            set_chuck_site_heights Wafer,Contact,<height>

        Per the SENTIO remote command manual, when the contact height is set this
        way the site's current separation gap and overtravel gap remain constant
        (absolute separation/overtravel heights are adapted by SENTIO), so nothing
        else has to be read back and re-sent. The chuck is NOT moved.

        Args:
            height: new contact height in micrometer
        """
        resp = self.prober.send_cmd(f"set_chuck_site_heights Wafer,Contact,{height}")
        print(f"   set_chuck_site_heights Wafer,Contact,{height} -> {resp.message()}")

    def take_image(
        self,
        snapshot_type : str = "CameraRaw",
        save_locally : bool =True,
        outputDir : str = "screenshots",
        num_columns : int = 5,
        num_rows : int = 5,
        column_spacing_um : int = -2967,
        row_spacing_um : int = 2476,
        start_x_um : int = 500,
        start_y_um : int = 110000,
        settle_time_s : float = 1,
    ):
        self.prober.take_image(snapshot_type, save_locally, outputDir, num_columns, num_rows, column_spacing_um, row_spacing_um, start_x_um, start_y_um, settle_time_s)

    def take_screenshot(
        self,
        filename: str = None,
        snapshot_type: str = "CameraRaw",
        save_locally: bool = True,
        output_dir: str = "screenshotsSVT",
    ):
        """
        Take a screenshot from the prober camera.

        Args:
            filename: Output filename (auto-generated if None)
            snapshot_type: "CameraRaw" or "WithOverlays"
            save_locally: If True, downloads to local machine; if False, saves on prober
            output_dir: Directory to save screenshots

        Returns:
            str: Full path to saved screenshot
        """
        import datetime
        import os
        
        # Map string to enum — only two valid values exist
        type_map = {
            "CameraRaw": SnapshotType.CameraRaw,
            "WithOverlays": SnapshotType.WithOverlays,
        }
        what = type_map.get(snapshot_type, SnapshotType.CameraRaw)

        if not filename:
            timestamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"screenshot_{timestamp}.jpg"

        # API always returns JPEG bytes — enforce .jpg regardless of user input
        if not filename.lower().endswith(('.jpg', '.jpeg')):
            filename = os.path.splitext(filename)[0] + '.jpg'

        if save_locally:
            os.makedirs(output_dir, exist_ok=True)
            full_path = os.path.join(output_dir, filename)
            self.prober.vision.snap_image(
                file=full_path,
                what=what,
                where=SnapshotLocation.Local
            )
        else:
            full_path = filename  # path on prober PC
            self.prober.vision.snap_image(
                file=full_path,
                what=what,
                where=SnapshotLocation.Prober
            )

        return full_path

    def get_chuck_stage(self):
        try:
            # Query position using Sentio library's status.get_prop() method
            # This sends: "status:get_prop Z_Position_Hint, chuck"
            # Response from Sentio: "0,0,Contact" or "0,0,Separation"
            # Library parses it and returns: "Contact" or "Separation"
            position = self.prober.status.get_prop("Z_Position_Hint", "chuck")

            # Convert to string and clean up
            position_str = str(position).strip()

            # Normalize to lowercase for comparison
            position_lower = position_str.lower()

            # Return formatted status: "In Contact" or "In Separation"
            if "contact" in position_lower:
                return "In Contact"

            elif "default" in position_lower or "def" in position_lower:
                return "In Default"
            else:
                # For any other position (Hover, Lift, Home, Overtravel)
                # Return as-is with "In " prefix
                return f"In {position_str}"

        except Exception as e:
            return f"Error: {str(e)}"
