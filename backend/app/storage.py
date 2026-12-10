import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import get_settings


def client():
    settings = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path" if settings.s3_force_path_style else "auto"},
        ),
    )


def ensure_bucket() -> None:
    settings = get_settings()
    s3 = client()
    try:
        s3.head_bucket(Bucket=settings.s3_bucket)
    except ClientError:
        s3.create_bucket(Bucket=settings.s3_bucket)


def presign_download(object_key: str, ttl_seconds: int) -> str:
    settings = get_settings()
    return client().generate_presigned_url(
        "get_object",
        Params={"Bucket": settings.s3_bucket, "Key": object_key},
        ExpiresIn=ttl_seconds,
    )


def delete_object(object_key: str) -> None:
    settings = get_settings()
    client().delete_object(Bucket=settings.s3_bucket, Key=object_key)


def upload_bytes(object_key: str, content: bytes, mime_type: str) -> None:
    settings = get_settings()
    client().put_object(Bucket=settings.s3_bucket, Key=object_key, Body=content, ContentType=mime_type)


def download_file(object_key: str, destination: str) -> None:
    settings = get_settings()
    client().download_file(Bucket=settings.s3_bucket, Key=object_key, Filename=destination)


def bucket_exists() -> bool:
    settings = get_settings()
    try:
        client().head_bucket(Bucket=settings.s3_bucket)
        return True
    except ClientError:
        return False
