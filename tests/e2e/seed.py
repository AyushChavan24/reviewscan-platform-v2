"""Seed a disposable database for browser tests and screenshots.

Every record here is clearly test data for a throwaway database. Never run
this against a real deployment.
"""
from datetime import timedelta

from app.db import SessionLocal
from app.models import Business, BusinessMember, Feedback, User, utcnow
from app.security import hash_password
from app.services.suggestions import seed_defaults

ADMIN = ("admin@reviewscan.test", "Admin-Password-2026")
OWNER = ("owner@makeit.test", "Owner-Password-2026")

BUSINESSES = [
    dict(name="MakeIt Digital Media", slug="makeit-digital-media", industry="digital_marketing", location="Pune, Maharashtra",
         website="https://makeit.example", google_review_url="https://g.page/r/TESTONLY-makeit/review",
         owner_email="owner@makeit.test", accent="#4F46E5"),
    dict(name="Bloom Beauty Studio", slug="bloom-beauty-studio", industry="beauty", location="Baner, Pune",
         website="https://bloom.example", google_review_url="https://g.page/r/TESTONLY-bloom/review",
         owner_email="hello@bloom.test", accent="#BE185D", welcome_message="Thanks for visiting Bloom! How was your appointment?"),
    dict(name="Chai Point Café", slug="chai-point-cafe", industry="restaurant", location="Kothrud, Pune",
         google_review_url="https://g.page/r/TESTONLY-chai/review", owner_email="", accent="#B45309"),
    dict(name="Northwind Repairs", slug="northwind-repairs", industry="services", location="Hinjewadi",
         google_review_url="", owner_email="desk@northwind.test", accent="#0F766E", active=False),
]

# Sample private feedback for the test database only.
FEEDBACK = [
    (0, 2, "The reels draft arrived two days later than we agreed. Please keep me posted on timelines.", "Priya S.", "priya@example.test", "sent", 0, True),
    (0, 3, "Good ideas in the meeting but the follow-up email never came.", "", "", "failed", 1, False),
    (0, 1, "I was billed twice for the same month. Please call me back.", "Rahul", "rahul@example.test", "pending", 2, False),
    (1, 3, "The salon was lovely but my appointment started 25 minutes late.", "Ananya", "", "sent", 1, True),
    (2, 2, "Tea was cold and the table was not cleaned before we sat down.", "", "", "pending", 3, False),
]


def main() -> None:
    with SessionLocal() as db:
        db.add(User(email=ADMIN[0], name="Ayush Chavan", password_hash=hash_password(ADMIN[1]), role="admin"))
        businesses = []
        for i, data in enumerate(BUSINESSES):
            b = Business(**data)
            b.created_at = utcnow() - timedelta(days=10 - i)
            db.add(b)
            db.flush()
            seed_defaults(db, b)
            businesses.append(b)
        owner = User(email=OWNER[0], name="Meera Joshi", password_hash=hash_password(OWNER[1]), role="owner")
        db.add(owner)
        db.flush()
        db.add(BusinessMember(user_id=owner.id, business_id=businesses[0].id))
        now = utcnow()
        for idx, rating, msg, name, email, status, days, read in FEEDBACK:
            db.add(Feedback(business_id=businesses[idx].id, rating=rating, message=msg, name=name, email=email,
                            ip_hash="seed", email_status=status, email_attempts=1 if status != "pending" else 0,
                            email_error="Timed out connecting to the mail server. Outbound SMTP may be blocked on this host." if status == "failed" else "",
                            created_at=now - timedelta(days=days, hours=2), read_at=now if read else None,
                            email_sent_at=now if status == "sent" else None))
        db.commit()


if __name__ == "__main__":
    main()
