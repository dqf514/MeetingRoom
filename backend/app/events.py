import asyncio
import hashlib
import hmac
import json
import logging
import time

import httpx

from .db import SessionLocal
from .models import WebhookDelivery, WebhookSubscription, utcnow
from .security import decrypt

logger = logging.getLogger(__name__)

EVENTS = [
    "meeting.started",
    "meeting.ended",
    "participant.joined",
    "participant.left",
    "recording.started",
    "recording.ready",
    "recording.failed",
]

MAX_ATTEMPTS = 5
POLL_INTERVAL_SECONDS = 2


def emit(db, tenant_id: str, event: str, data: dict) -> int:
    """Queue an outbound webhook delivery for every matching subscription."""
    subscriptions = (
        db.query(WebhookSubscription)
        .filter(WebhookSubscription.tenant_id == tenant_id, WebhookSubscription.active.is_(True))
        .all()
    )
    queued = 0
    for subscription in subscriptions:
        wanted = subscription.events or []
        if event not in wanted and "*" not in wanted:
            continue
        db.add(
            WebhookDelivery(
                subscription_id=subscription.id,
                event=event,
                payload={"event": event, "data": data},
                status="pending",
                attempts=0,
                next_attempt_at=utcnow(),
            )
        )
        queued += 1
    if queued:
        db.commit()
    return queued


async def delivery_worker() -> None:
    while True:
        try:
            await _deliver_due()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("webhook delivery loop failed")
        await asyncio.sleep(POLL_INTERVAL_SECONDS)


async def _deliver_due() -> None:
    with SessionLocal() as db:
        due = (
            db.query(WebhookDelivery)
            .filter(WebhookDelivery.status == "pending", WebhookDelivery.next_attempt_at <= utcnow())
            .limit(20)
            .all()
        )
        jobs = []
        for delivery in due:
            subscription = db.get(WebhookSubscription, delivery.subscription_id)
            if subscription is None or not subscription.active:
                delivery.status = "failed"
                delivery.last_error = "subscription removed"
                continue
            jobs.append(
                (
                    delivery.id,
                    subscription.url,
                    decrypt(subscription.secret_enc),
                    delivery.event,
                    delivery.payload,
                    delivery.attempts,
                )
            )
        db.commit()

    for delivery_id, url, secret, event, payload, attempts in jobs:
        body = json.dumps({**payload, "timestamp": int(time.time())}, ensure_ascii=False, separators=(",", ":"))
        timestamp = str(int(time.time()))
        signature = hmac.new(secret.encode(), f"{timestamp}.{body}".encode(), hashlib.sha256).hexdigest()
        status_code: int | None = None
        error: str | None = None
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(
                    url,
                    content=body.encode(),
                    headers={
                        "Content-Type": "application/json",
                        "X-Webhook-Event": event,
                        "X-Webhook-Timestamp": timestamp,
                        "X-Webhook-Signature": f"sha256={signature}",
                        "X-Webhook-Delivery": delivery_id,
                    },
                )
            status_code = response.status_code
            if not 200 <= status_code < 300:
                error = f"HTTP {status_code}"
        except Exception as exc:
            error = str(exc)

        with SessionLocal() as db:
            delivery = db.get(WebhookDelivery, delivery_id)
            if delivery is None:
                continue
            delivery.attempts = attempts + 1
            delivery.response_code = status_code
            delivery.last_error = error
            if error is None:
                delivery.status = "delivered"
            elif delivery.attempts >= MAX_ATTEMPTS:
                delivery.status = "failed"
            else:
                delivery.next_attempt_at = utcnow() + _backoff(delivery.attempts)
            db.commit()


def _backoff(attempts: int):
    from datetime import timedelta

    return timedelta(seconds=min(300, 10 * 2 ** (attempts - 1)))
