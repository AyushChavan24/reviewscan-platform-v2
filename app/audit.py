from sqlalchemy.orm import Session

from .models import AuditLog, User


def record(db: Session, actor: User | None, action: str, target_type: str = "",
           target_id: int | None = None, detail: str = "") -> None:
    """Add an audit entry to the current transaction (caller commits).

    `detail` must never contain passwords, tokens or customer feedback text.
    """
    db.add(AuditLog(
        actor_id=actor.id if actor else None,
        actor_email=actor.email if actor else "system",
        action=action,
        target_type=target_type,
        target_id=target_id,
        detail=detail[:300],
    ))
