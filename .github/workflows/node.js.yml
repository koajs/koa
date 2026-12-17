name: Node.js CI

on:
  push:
    branches: [master]
  pull_request:
    branches: [master]

jobs:
  build:

    runs-on: ubuntu-latest
    permissions:
      contents: read

    strategy:
      matrix:
        node-version: [22.x, 24.x, 26.x]

    steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        persist-credentials: false
    - name: Use Node.js ${{ matrix.node-version }}
      uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
      with:
        node-version: ${{ matrix.node-version }}
    - run: npm ci
    - name: Smoke-test proposed benchmark fixtures
      if: matrix.node-version == '26.x'
      run: npm run bench -- --smoke
    - if: matrix.node-version != '26.x'
      run: npm test
    - if: matrix.node-version == '26.x'
      run: npm run lint
    - name: Run discovered tests with coverage
      if: matrix.node-version == '26.x'
      run: npm run test:coverage
    - name: Upload coverage to Codecov
      if: matrix.node-version == '26.x'
      uses: codecov/codecov-action@v7
      with:
        token: ${{ secrets.CODECOV_TOKEN }}

  benchmark-components:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    strategy:
      fail-fast: false
      matrix:
        component: [application, request, response, search-params]
    steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        persist-credentials: false
    - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
      with:
        node-version: 26.x
    - name: Check out the benchmark baseline
      uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        ref: ${{ github.event.pull_request.base.sha || (github.event.before != '0000000000000000000000000000000000000000' && github.event.before) || github.sha }}
        path: .bench-base
        persist-credentials: false
    - name: Install the benchmark harness and baseline
      run: |
        npm ci --ignore-scripts
        npm ci --prefix .bench-base --omit=dev --ignore-scripts
        echo 'BENCH_HARNESS=.' >> "$GITHUB_ENV"
    - name: Install the latest published Koa release
      id: release
      if: github.event_name == 'pull_request'
      continue-on-error: true
      run: |
        npm install --prefix .bench-release --save-exact --ignore-scripts --no-audit --no-fund koa@latest
        mkdir -p coverage/bench
        cp .bench-release/package-lock.json coverage/bench/release-lock.json
        echo "BENCH_RELEASE=$GITHUB_WORKSPACE/.bench-release/node_modules/koa" >> "$GITHUB_ENV"
    - name: Report unavailable release comparison
      if: steps.release.outcome == 'failure'
      run: echo 'The koa@latest setup failed. Only base and head are being compared.' >> "$GITHUB_STEP_SUMMARY"
    - name: Run benchmarks
      id: bench
      env:
        COMPONENT: ${{ matrix.component }}
        BENCH_DEFER_EVIDENCE: 'true'
      run: node "$BENCH_HARNESS/tests/bench" .bench-base . "$COMPONENT"
    - name: Upload measurements and CPU profiles
      id: profiles
      if: always() && steps.bench.outputs.report != ''
      uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7
      with:
        name: benchmarks-${{ matrix.component }}
        path: coverage/bench
        overwrite: true
    - name: Summarize benchmarks
      if: "!cancelled() && steps.bench.outputs.report != ''"
      env:
        REPORT: ${{ steps.bench.outputs.report }}
        RESULT: ${{ steps.bench.outcome }}
        ARTIFACT_ID: ${{ steps.profiles.outputs.artifact-id }}
        PR_HEAD_SHA: ${{ github.event.pull_request.head.sha }}
      run: node -e "require('./' + process.env.BENCH_HARNESS + '/tests/bench').summary()"

  benchmark:
    needs: benchmark-components
    if: always()
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
    - name: Check component jobs
      env:
        RESULT: ${{ needs.benchmark-components.result }}
      run: test "$RESULT" = success
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        persist-credentials: false
    - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
      with:
        node-version: 26.x
    - run: npm ci --ignore-scripts
    - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
      with:
        pattern: benchmarks-*
        path: coverage/bench
        merge-multiple: true
    - name: Check evidence across the complete suite
      run: node tests/bench --check coverage/bench
