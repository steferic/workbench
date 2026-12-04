# A sample project

The smallest project that has its own devices (tools/sources.js): one device, `sample-meter`, with its generator, its
screen (a kit), a Max host, a web host and a test. The DSM's tests use it (tests/project.test.js) to check that the DSM
loads a project's files: the loader, the Max bundle, the generators and the test runner. Copy this layout to start a
project:

    .dsm/project.json        the folders below
    dsm/components/          the components (generated: python3 dsm/devgen/sample-meter.py)
    dsm/kits/                the screens: one classic script each (DSM.<name> = ...)
    dsm/hosts/max/           the Max hosts
    dsm/hosts/web/           the web hosts (the stage and the canvas)
    dsm/devgen/              the generators; _dsm.py finds the DSM's tools/devgen
    dsm/tests/               the tests; _dsm.js loads the DSM with this project

Run its tests from the DSM: `node tools/test.js --project examples/project`.
