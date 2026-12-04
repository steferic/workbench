"""Loaded by every Python process of a test run (tools/test.js puts this folder on PYTHONPATH): it notes every file that
the process opens, every directory that it lists, every path that it finds missing and every module that it imports,
and at exit writes them to $DSM_TRACK_DIR/<pid>.json. The runner hashes them: a test file whose inputs did not change
does not run again."""
import os

if os.environ.get('DSM_TRACK_DIR'):
    import atexit, builtins, io, json, sys
    _files, _dirs, _missing = set(), set(), set()

    def _abs(p):
        try:
            return os.path.abspath(os.fspath(p)) if isinstance(p, (str, bytes, os.PathLike)) and not isinstance(p, int) else None
        except Exception:
            return None

    def _opener(f):
        def wrapped(file, *a, **k):
            p = _abs(file)
            try:
                r = f(file, *a, **k)
            except FileNotFoundError:
                if p: _missing.add(p)
                raise
            if p: _files.add(p)
            return r
        return wrapped
    builtins.open = _opener(builtins.open)
    io.open = builtins.open

    def _lister(f):
        def wrapped(path='.', *a, **k):
            p = _abs(path)
            r = f(path, *a, **k)
            if p: _dirs.add(p)
            return r
        return wrapped
    os.listdir = _lister(os.listdir)
    os.scandir = _lister(os.scandir)

    _exists = os.path.exists
    def _probe(p):
        r = _exists(p)
        a = _abs(p)
        if a: (_files if r else _missing).add(a)
        return r
    os.path.exists = _probe

    @atexit.register
    def _write():
        for m in list(sys.modules.values()):
            f = getattr(m, '__file__', None)
            if f: _files.add(os.path.abspath(f))
        if sys.argv and sys.argv[0] and _exists(sys.argv[0]): _files.add(os.path.abspath(sys.argv[0]))
        d = os.environ['DSM_TRACK_DIR']
        os.makedirs(d, exist_ok=True)
        with io.FileIO(os.path.join(d, '%d.json' % os.getpid()), 'w') as out:
            out.write(json.dumps({'files': sorted(_files), 'dirs': sorted(_dirs), 'missing': sorted(_missing)}).encode())
