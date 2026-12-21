# bin/

The folder that the stand-in of `setup.sh load` puts first on the `PATH` of the environment of the test programs, as
a real `setup.sh` may put the folder of its Python environment there. The tests look for it at the head of the `PATH`
that `RunSequence` gets.
