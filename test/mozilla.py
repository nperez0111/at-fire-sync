# /// script
# requires-python = ">=3.10"
# dependencies = ["pytest>=9,<10", "hawkauthlib==2.0.0", "tokenlib==2.0.0", "webtest>=3.0.6,<4", "simplejson>=3.20,<4"]
# ///
"""After installing project dependencies, run: uv run test/mozilla.py -q -rsx

Pass --runxfail for raw upstream failures. The only network requests are for
dependencies and pinned source; even DELETE /1.5/<uid> uses the in-memory app.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

import pytest
from webob import Request, Response
from webtest import TestApp
from webtest.app import AppError

REVISION = 'fae99bda92c9cff3bc6cf3b00ac32054078dc37c'
FILES = {
    'helpers.py': 'b94a240502e7f86eaf4bac8a4bfaafe974b8124f1f1f6d0f8311ee7dce09ee62',
    'test_storage.py': 'e0a58fd96029bc754cbfc562bee3ddc7c701d19e39ed41122e16b1cc669ee830',
}
DIFFERENCES = {
    'test_batch_size_limits': 'Single-record cap is 256 KiB, below the 1 MiB POST cap',
    'test_that_404_responses_have_a_json_body': 'Unmatched H3 routes return a JSON object, not 0',
    'test_patch_is_not_allowed': 'Unmatched H3 methods return 404 rather than 405',
    'test_cors_settings_are_set': 'No preflight route for Mozilla heartbeat',
    'test_cors_allows_any_origin': 'No wildcard CORS for Mozilla heartbeat',
}


def pytest_collection_modifyitems(items):
    for item in items:
        if item.name in DIFFERENCES:
            expected = AssertionError if item.name in {
                'test_that_404_responses_have_a_json_body', 'test_patch_is_not_allowed'
            } else AppError
            item.add_marker(pytest.mark.xfail(
                reason=DIFFERENCES[item.name], strict=True, raises=expected
            ))


def upstream(root):
    folder = root / 'tools/integration_tests'
    folder.mkdir(parents=True)
    for name, digest in FILES.items():
        url = f'https://raw.githubusercontent.com/mozilla-services/syncstorage-rs/{REVISION}/tools/integration_tests/{name}'
        with urllib.request.urlopen(url, timeout=30) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'Unexpected upstream content: {name}')
        (folder / name).write_bytes(data)
    return folder / 'test_storage.py'


@pytest.fixture(scope='session')
def bridge():
    with subprocess.Popen(
        ['node', '--import', 'tsx', 'test/mozilla.ts'],
        env=dict(os.environ, NODE_ENV='test'),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as node:
        def send(**message):
            print(json.dumps(message), file=node.stdin, flush=True)
            line = node.stdout.readline()
            if not line:
                raise RuntimeError('Mozilla test bridge exited')
            return json.loads(line)
        try:
            yield send
        finally:
            node.stdin.close()


@pytest.fixture
def st_ctx(bridge, monkeypatch, request):
    from tools.integration_tests import helpers

    if request.node.name == 'test_accessing_info_collections_with_an_expired_token':
        pytest.skip('Requires forging Mozilla tokenlib credentials; expired grants are rejected here')

    def issue(policy, host):
        token = bridge()
        return dict(user_id=token['uid'], fxa_uid=token['did'], fxa_kid=token['kid'],
                    hashed_fxa_uid=token['hashed_fxa_uid'], auth_token=token['id'],
                    auth_secret=token['key'], host_url=token['origin'])

    def local(environ, start_response):
        req = Request(environ)
        result = bridge(path=req.path_qs, method=req.method, headers=dict(req.headers),
                        body=req.body.decode())
        response = Response(status=result['status'], headerlist=list(map(tuple, result['headers'])),
                            body=result['body'].encode())
        return response(environ, start_response)

    # Keep upstream Hawk signing and switch_user; replace its network transport and issuer.
    monkeypatch.setattr(helpers, 'make_auth_state', issue)
    monkeypatch.setattr(helpers, 'TestApp', lambda url, **kw: TestApp(local, **kw))
    ctx = issue(None, None)
    auth = dict(auth_token=ctx.pop('auth_token'), auth_secret=ctx.pop('auth_secret'))
    app = helpers.make_test_app(ctx['host_url'], auth)
    return dict(ctx, app=app, root=f"/1.5/{ctx['user_id']}", auth_state=auth, auth_policy=None)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        suite = upstream(Path(tmp))
        sys.path.insert(0, tmp)
        sys.exit(pytest.main([str(suite), *sys.argv[1:]], plugins=[sys.modules[__name__]]))
