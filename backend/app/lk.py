import json
import time
from datetime import timedelta

import jwt
from livekit import api as lkapi

from .config import get_settings

class LiveKitError(Exception):
    pass


def _client() -> lkapi.LiveKitAPI:
    settings = get_settings()
    return lkapi.LiveKitAPI(
        url=settings.livekit_url,
        api_key=settings.livekit_api_key,
        api_secret=settings.livekit_api_secret,
    )


def issue_token(
    *,
    identity: str,
    name: str,
    room: str,
    role: str,
    tenant_id: str,
    meeting_code: str,
    screen_share_enabled: bool = True,
    camera_enabled: bool = False,
    activity_identity: str | None = None,
    avatar_url: str = "",
) -> str:
    """Sign a participant token. Tenant and role are embedded both as participant
    attributes and as custom JWT claims so the media plane can enforce isolation
    once multiple tenants share a cluster."""
    settings = get_settings()
    token = lkapi.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
    token.with_identity(identity).with_name(name)
    token.with_metadata(json.dumps({"tenant_id": tenant_id, "meeting_code": meeting_code, "role": role, "avatar_url": avatar_url}, ensure_ascii=False))
    token.with_attributes({"tenant_id": tenant_id, "meeting_code": meeting_code, "role": role})
    sources = ["microphone"]
    if camera_enabled:
        sources.append("camera")
    if screen_share_enabled or role == "host":
        sources.extend(["screen_share", "screen_share_audio"])
    token.with_grants(
        lkapi.VideoGrants(
            room_join=True,
            room=room,
            can_publish=True,
            can_subscribe=True,
            can_publish_data=role == "host",
            can_publish_sources=sources,
            can_update_own_metadata=True,
            room_admin=role == "host",
        )
    )
    token.with_ttl(timedelta(hours=settings.token_ttl_hours))

    claims = json.loads(token.to_claims_json())
    claims.pop("identity", None)
    now = int(time.time())
    claims.update(
        {
            "sub": identity,
            "iss": settings.livekit_api_key,
            "nbf": now,
            "exp": now + settings.token_ttl_hours * 3600,
            "tenant_id": tenant_id,
            "meeting_code": meeting_code,
            "role": role,
            "activity_identity": activity_identity or identity,
        }
    )
    return jwt.encode(claims, settings.livekit_api_secret, algorithm="HS256")


async def ensure_room(room_name: str, *, max_participants: int, metadata: dict) -> None:
    async with _client() as client:
        rooms = await client.room.list_rooms(lkapi.ListRoomsRequest(names=[room_name]))
        if rooms.rooms:
            return
        await client.room.create_room(
            lkapi.CreateRoomRequest(
                name=room_name,
                max_participants=max_participants,
                empty_timeout=300,
                departure_timeout=20,
                metadata=json.dumps(metadata, ensure_ascii=False),
            )
        )


async def end_room(room_name: str) -> None:
    async with _client() as client:
        await client.room.delete_room(lkapi.DeleteRoomRequest(room=room_name))


async def allow_participant_microphone(room_name: str, identity: str, screen_share_enabled: bool, camera_enabled: bool) -> None:
    sources = [lkapi.TrackSource.MICROPHONE]
    if camera_enabled:
        sources.append(lkapi.TrackSource.CAMERA)
    if screen_share_enabled:
        sources.extend([lkapi.TrackSource.SCREEN_SHARE, lkapi.TrackSource.SCREEN_SHARE_AUDIO])
    async with _client() as client:
        await client.room.update_participant(
            lkapi.UpdateParticipantRequest(
                room=room_name,
                identity=identity,
                permission=lkapi.ParticipantPermission(
                    can_publish=True,
                    can_subscribe=True,
                    can_publish_data=False,
                    can_publish_sources=sources,
                ),
            )
        )


async def set_participant_role(room_name: str, identity: str, role: str, tenant_id: str, meeting_code: str, screen_share_enabled: bool, camera_enabled: bool) -> None:
    sources = [lkapi.TrackSource.MICROPHONE]
    if camera_enabled:
        sources.append(lkapi.TrackSource.CAMERA)
    if screen_share_enabled or role == "host":
        sources.extend([lkapi.TrackSource.SCREEN_SHARE, lkapi.TrackSource.SCREEN_SHARE_AUDIO])
    async with _client() as client:
        await client.room.update_participant(
            lkapi.UpdateParticipantRequest(
                room=room_name,
                identity=identity,
                metadata=json.dumps({"tenant_id": tenant_id, "meeting_code": meeting_code, "role": role}, ensure_ascii=False),
                attributes={"tenant_id": tenant_id, "meeting_code": meeting_code, "role": role},
                permission=lkapi.ParticipantPermission(
                    can_publish=True,
                    can_subscribe=True,
                    can_publish_data=True,
                    can_publish_sources=sources,
                ),
            )
        )


async def notify_meeting_settings_changed(room_name: str) -> None:
    async with _client() as client:
        await client.room.send_data(
            lkapi.SendDataRequest(
                room=room_name,
                data=json.dumps({"type": "settings_changed"}).encode(),
                kind=lkapi.DataPacket.Kind.RELIABLE,
                topic="meeting-settings",
            )
        )


async def notify_collaboration_changed(room_name: str) -> None:
    async with _client() as client:
        await client.room.send_data(
            lkapi.SendDataRequest(
                room=room_name,
                data=json.dumps({"type": "collaboration_changed"}).encode(),
                kind=lkapi.DataPacket.Kind.RELIABLE,
                topic="meeting-collaboration",
            )
        )


async def notify_annotations_changed(room_name: str) -> None:
    async with _client() as client:
        await client.room.send_data(
            lkapi.SendDataRequest(
                room=room_name,
                data=json.dumps({"type": "annotations_changed"}).encode(),
                kind=lkapi.DataPacket.Kind.RELIABLE,
                topic="meeting-annotations",
            )
        )


async def list_participants(room_name: str) -> list[lkapi.ParticipantInfo]:
    async with _client() as client:
        response = await client.room.list_participants(lkapi.ListParticipantsRequest(room=room_name))
    return list(response.participants)


async def count_participants(room_name: str) -> int:
    async with _client() as client:
        response = await client.room.list_participants(lkapi.ListParticipantsRequest(room=room_name))
    return len(response.participants)


async def list_rooms() -> list[lkapi.Room]:
    async with _client() as client:
        response = await client.room.list_rooms(lkapi.ListRoomsRequest())
    return list(response.rooms)


async def start_composite_recording(room_name: str, layout: str, object_key: str) -> lkapi.EgressInfo:
    settings = get_settings()
    request = lkapi.RoomCompositeEgressRequest(
        room_name=room_name,
        layout=layout,
        custom_base_url=settings.recorder_base_url,
        file_outputs=[
            lkapi.EncodedFileOutput(
                file_type=lkapi.EncodedFileType.MP4,
                filepath=object_key,
                s3=lkapi.S3Upload(
                    access_key=settings.s3_access_key,
                    secret=settings.s3_secret_key,
                    region=settings.s3_region,
                    endpoint=settings.s3_endpoint_internal,
                    bucket=settings.s3_bucket,
                    force_path_style=settings.s3_force_path_style,
                ),
            )
        ],
        advanced=lkapi.EncodingOptions(
            width=settings.recording_width,
            height=settings.recording_height,
            framerate=settings.recording_framerate,
            video_codec=lkapi.VideoCodec.H264_MAIN,
            video_bitrate=settings.recording_video_bitrate,
            key_frame_interval=2,
            audio_codec=lkapi.AudioCodec.AAC,
            audio_bitrate=settings.recording_audio_bitrate,
            audio_frequency=48000,
        ),
    )
    async with _client() as client:
        return await client.egress.start_room_composite_egress(request)


async def stop_recording(egress_id: str) -> lkapi.EgressInfo:
    async with _client() as client:
        return await client.egress.stop_egress(lkapi.StopEgressRequest(egress_id=egress_id))


async def list_egress(*, room_name: str | None = None, active: bool | None = None) -> list[lkapi.EgressInfo]:
    async with _client() as client:
        response = await client.egress.list_egress(
            lkapi.ListEgressRequest(room_name=room_name or "", active=active)
        )
    return list(response.items)


def verify_webhook(body: str, authorization: str) -> lkapi.WebhookEvent:
    settings = get_settings()
    verifier = lkapi.TokenVerifier(settings.livekit_api_key, settings.livekit_api_secret)
    token = authorization.removeprefix("Bearer ").strip()
    return lkapi.WebhookReceiver(verifier).receive(body, token)


def track_source_name(value) -> str:
    try:
        return lkapi.TrackSource.Name(value).lower()
    except (ValueError, TypeError):
        return "unknown"


def track_kind_name(value) -> str:
    try:
        return lkapi.TrackType.Name(value).lower()
    except (ValueError, TypeError):
        return "unknown"


def egress_status_name(value) -> str:
    try:
        return lkapi.EgressStatus.Name(value)
    except (ValueError, TypeError):
        return "EGRESS_STARTING"
