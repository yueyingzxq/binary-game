from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

InquiryStatus = Literal["new", "reviewing", "quoted", "in_progress", "delivered", "archived"]

STATUS_LABELS: dict[str, str] = {
    "new": "待沟通",
    "reviewing": "需求评估",
    "quoted": "已报价",
    "in_progress": "开发中",
    "delivered": "已交付",
    "archived": "已归档",
}

VALID_STATUSES = set(STATUS_LABELS.keys())


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_username: str | None = Field(default=None, min_length=2, max_length=64)
    new_password: str = Field(..., min_length=6, max_length=128)


class PublicMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)


class AdminMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)
    is_public: bool = True


class AdminInquiryPatchRequest(BaseModel):
    status: InquiryStatus | None = None
    internal_notes: str | None = Field(default=None, max_length=10000)
    public_note: str | None = Field(default=None, max_length=2000)


class CaseStudyPayload(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    category: str = Field(..., min_length=1, max_length=40)
    client_type: str = Field(..., min_length=1, max_length=80)
    delivery_days: str = Field(..., min_length=1, max_length=40)
    problem: str = Field(..., min_length=1, max_length=1000)
    solution: str = Field(..., min_length=1, max_length=1000)
    outcome: str = Field(..., min_length=1, max_length=1000)
    tags: list[str] = Field(default_factory=list, max_length=10)
    sort_order: int = 0
    is_published: bool = True


class ProfilePayload(BaseModel):
    brand_name: str = Field(..., min_length=1, max_length=60)
    brand_subtitle: str = Field(..., max_length=120)
    hero_badge: str = Field(..., max_length=120)
    hero_title: str = Field(..., min_length=1, max_length=200)
    hero_desc: str = Field(..., max_length=600)
    availability_status: str = Field(..., max_length=40)
    wechat_id: str = Field(default="", max_length=80)
    wechat_qr_filename: str = Field(default="", max_length=160)
    email: str = Field(default="", max_length=120)
    telegram: str = Field(default="", max_length=80)
    working_hours: str = Field(default="", max_length=120)
    location: str = Field(default="", max_length=120)
    footer_note: str = Field(default="", max_length=200)


class ServiceItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=40)
    icon: str = Field(default="layers", max_length=40)
    title: str = Field(..., min_length=1, max_length=80)
    subtitle: str = Field(default="", max_length=120)
    description: str = Field(..., max_length=500)
    examples: list[str] = Field(default_factory=list, max_length=8)
    typical_days: str = Field(default="", max_length=40)


class WorkflowItem(BaseModel):
    step: str = Field(..., min_length=1, max_length=12)
    title: str = Field(..., min_length=1, max_length=80)
    description: str = Field(..., max_length=400)
    duration: str = Field(default="", max_length=40)


class PricingItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=40)
    name: str = Field(..., min_length=1, max_length=80)
    price: str = Field(..., min_length=1, max_length=60)
    duration: str = Field(default="", max_length=60)
    highlight: bool = False
    summary: str = Field(default="", max_length=200)
    features: list[str] = Field(default_factory=list, max_length=12)


class FaqItem(BaseModel):
    q: str = Field(..., min_length=1, max_length=200)
    a: str = Field(..., min_length=1, max_length=1000)
