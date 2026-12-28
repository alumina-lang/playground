"""Generate the expected signature for the unit test in libraries/s3.

    uv run --with botocore tests/sigv4.py
"""
import datetime
from unittest import mock
import botocore.auth, botocore.awsrequest, botocore.credentials

credentials = botocore.credentials.Credentials("AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")
request = botocore.awsrequest.AWSRequest("PUT", "http://localhost:9000/examplebucket/a%20b.txt", data=b"Hello!")
now = datetime.datetime(2013, 5, 24, tzinfo=datetime.timezone.utc)
names = [n for n in ("get_current_datetime", "datetime") if hasattr(botocore.auth, n)]
if names[0] == "get_current_datetime":
    patch = mock.patch.object(botocore.auth, "get_current_datetime", lambda *a, **k: now)
else:
    patch = mock.patch.object(botocore.auth, "datetime", mock.Mock(datetime=mock.Mock(utcnow=lambda: now)))
with patch:
    botocore.auth.S3SigV4Auth(credentials, "s3", "us-east-1").add_auth(request)
print(request.headers["Authorization"])
