"""Review-writing suggestions.

Suggestions help customers put their own experience into words. They are
short, factual statements a customer should pick *only if true*, and they
never contain fill-in placeholders. Customers can edit any suggestion
before copying it.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from sqlalchemy.orm import Session

from ..models import Business, ReviewSuggestion

DATA = Path(__file__).resolve().parent.parent / "data"

INDUSTRIES = {
    "general": "General",
    "digital_marketing": "Digital marketing",
    "restaurant": "Restaurant & café",
    "beauty": "Beauty & wellness",
    "retail": "Retail & shop",
    "services": "Professional services",
}

GENERAL = [
    ("Friendly team", "General", "The team at {business} was friendly and approachable throughout my visit."),
    ("Clear explanations", "General", "I appreciated the clear explanations and straightforward answers to my questions."),
    ("Helpful staff", "General", "The staff were helpful when I needed information about their services."),
    ("Professional", "General", "My interaction with {business} was professional and pleasant."),
    ("Easy to reach", "Communication", "It was easy to contact the team and discuss what I needed."),
    ("Patient team", "Communication", "The team took time to listen and answer my questions patiently."),
    ("Prompt reply", "Communication", "I received a timely response when I contacted {business}."),
    ("Clear next steps", "Communication", "I appreciated how clearly the next steps were explained."),
    ("Respectful service", "Service", "I felt listened to and treated respectfully by the team."),
    ("Attentive staff", "Service", "The team was attentive to the questions I raised."),
    ("Pleasant experience", "Service", "My experience with {business} was pleasant overall."),
    ("Would recommend", "Service", "Based on my experience, I would recommend {business}."),
]

RESTAURANT = [
    ("Tasty food", "Food", "The food at {business} was tasty and freshly prepared."),
    ("Good portions", "Food", "The portions were generous and the dishes were well presented."),
    ("Friendly service", "Service", "The staff were friendly and made us feel welcome."),
    ("Quick service", "Service", "Our order was served quickly and the team checked in on us."),
    ("Clean space", "Atmosphere", "The place was clean and comfortable to sit in."),
    ("Nice atmosphere", "Atmosphere", "I enjoyed the relaxed atmosphere at {business}."),
    ("Good value", "Value", "I felt the prices were fair for the quality of food."),
    ("Will return", "Overall", "I had a good meal at {business} and would happily come back."),
]

BEAUTY = [
    ("Happy with result", "Results", "I was happy with the result of my appointment at {business}."),
    ("Listened carefully", "Consultation", "The stylist listened carefully to what I wanted before starting."),
    ("Relaxing visit", "Experience", "My visit was relaxing and the team made me feel comfortable."),
    ("Clean studio", "Experience", "The studio was clean and well organised."),
    ("On time", "Experience", "My appointment started on time and nothing felt rushed."),
    ("Helpful advice", "Consultation", "I received useful advice on caring for my look at home."),
    ("Friendly staff", "Service", "Everyone at {business} was friendly and professional."),
    ("Would recommend", "Overall", "I would recommend {business} to friends looking for a good salon."),
]

RETAIL = [
    ("Good selection", "Products", "{business} had a good selection of products to choose from."),
    ("Helpful staff", "Service", "The staff helped me find exactly what I was looking for."),
    ("Fair prices", "Value", "The prices felt fair for the quality of the products."),
    ("Easy checkout", "Service", "Checkout was quick and easy."),
    ("Well organised", "Store", "The store was tidy and well organised."),
    ("Good advice", "Service", "I received honest advice that helped me choose the right product."),
    ("Will shop again", "Overall", "I had a good shopping experience and would visit {business} again."),
]

SERVICES = [
    ("Professional work", "Quality", "{business} handled my work professionally and with care."),
    ("Clear pricing", "Communication", "The pricing was explained clearly before any work started."),
    ("Kept me updated", "Communication", "The team kept me updated throughout the process."),
    ("On schedule", "Delivery", "The work was completed within the time we agreed."),
    ("Knowledgeable", "Quality", "The team was knowledgeable and answered my questions clearly."),
    ("Easy to work with", "Experience", "Working with {business} was straightforward and stress-free."),
    ("Would recommend", "Overall", "I would recommend {business} to anyone needing similar help."),
]

PACKS = {"general": GENERAL, "restaurant": RESTAURANT, "beauty": BEAUTY, "retail": RETAIL, "services": SERVICES}

PLACEHOLDER_RE = re.compile(r"[\[\]{}<>]")


def default_suggestions(industry: str, business_name: str) -> list[dict]:
    if industry == "digital_marketing":
        rows = json.loads((DATA / "digital_marketing.json").read_text(encoding="utf-8"))
        items = [(r["title"], r["category"], r["text"]) for r in rows]
    else:
        items = PACKS.get(industry, GENERAL)
    return [
        {"title": t, "category": c, "text": text.replace("{business}", business_name)}
        for t, c, text in items
    ]


def validate_suggestion(title: str, category: str, text: str) -> dict:
    title, category, text = title.strip(), (category.strip() or "General"), " ".join(text.split())
    if not 2 <= len(title) <= 80:
        raise ValueError("Each suggestion needs a short title (2–80 characters).")
    if len(category) > 40:
        raise ValueError("Categories must be 40 characters or fewer.")
    if not 15 <= len(text) <= 500:
        raise ValueError("Suggestion text must be 15–500 characters.")
    if PLACEHOLDER_RE.search(text) or PLACEHOLDER_RE.search(title):
        raise ValueError("Remove placeholder brackets such as [ ], { } or < > from suggestions.")
    return {"title": title, "category": category, "text": text}


def replace_suggestions(db: Session, business: Business, rows: list[dict]) -> None:
    business.suggestions.clear()
    db.flush()
    for i, row in enumerate(rows):
        business.suggestions.append(ReviewSuggestion(position=i, **row))


def seed_defaults(db: Session, business: Business) -> None:
    replace_suggestions(db, business, default_suggestions(business.industry, business.name))


def public_suggestions(business: Business) -> list[dict]:
    return [
        {"title": s.title, "category": s.category, "text": s.text}
        for s in business.suggestions
        if not PLACEHOLDER_RE.search(s.text)
    ]
