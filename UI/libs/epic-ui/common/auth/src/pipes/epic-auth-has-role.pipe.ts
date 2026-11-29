import { inject, Pipe, PipeTransform } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'

import { EpicAuthRoles } from '../models'
import { EpicAuthService } from '../services'


/**
 * True when the logged-in user has the role or a role above it (User < Expert < Developer < Admin); false without a
 * user. For a part of a template that some roles only see, with the control flow of Angular:
 *
 * ```html
 * @if ('Admin' | epicHasRole) { <section>…</section> }
 * @if ('Expert' | epicHasRole) { <button>Edit</button> } @else { <span>Read only</span> }
 * <button [disabled]="!('Expert' | epicHasRole)">Edit</button>
 * ```
 *
 * The role is the enum or its text (`'Admin'`). The pipe follows the logged-in user: it reads the user as a signal, so a
 * log-in, a log-out or a new own role updates the template at once, also with `OnPush`. It is impure for that reason:
 * a pure pipe would keep its first answer for the same role. Its work is one lookup. It only hides: the BFF refuses
 * what a role may not use (`403`).
 */
@Pipe({
    name: 'epicHasRole',
    pure: false,
})
export class EpicAuthHasRolePipe implements PipeTransform {

    private readonly user = toSignal(inject(EpicAuthService).user$, { initialValue: null })

    transform(minimum: EpicAuthRoles.Role): boolean {
        return EpicAuthRoles.hasRole(this.user(), minimum)
    }

}
