export interface SiteProfile {
  brand_name: string;
  brand_subtitle: string;
  hero_badge: string;
  hero_title: string;
  hero_desc: string;
  availability_status: string;
  wechat_id: string;
  has_wechat_qr?: boolean;
  email: string;
  telegram: string;
  working_hours: string;
  location: string;
  footer_note: string;
}

export interface ServiceItem {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  description: string;
  examples: string[];
  typical_days: string;
}

export interface WorkflowItem {
  step: string;
  title: string;
  description: string;
  duration: string;
}

export interface PricingItem {
  id: string;
  name: string;
  price: string;
  duration: string;
  highlight: boolean;
  summary: string;
  features: string[];
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface CaseStudy {
  id: number;
  title: string;
  category: string;
  client_type: string;
  delivery_days: string;
  problem: string;
  solution: string;
  outcome: string;
  tags: string[];
  sort_order: number;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicSiteData {
  profile: SiteProfile;
  services: ServiceItem[];
  workflow: WorkflowItem[];
  pricing: PricingItem[];
  faqs: FaqItem[];
  cases: CaseStudy[];
  base_path: string;
  max_upload_mb: number;
}

export type InquiryStatus = 'new' | 'reviewing' | 'quoted' | 'in_progress' | 'delivered' | 'archived';

export interface InquiryMessage {
  id: number;
  sender_role: 'client' | 'studio';
  content: string;
  is_public?: boolean;
  created_at: string;
}

export interface PublicInquiryDetail {
  tracking_code: string;
  project_type: string;
  title: string;
  description: string;
  target_users: string;
  budget_range: string;
  timeline: string;
  contact_name: string;
  contact_method: string;
  contact_masked: string;
  status: InquiryStatus;
  status_label: string;
  has_attachment: boolean;
  attachment_name: string;
  created_at: string;
  updated_at: string;
  messages: InquiryMessage[];
}

export interface AdminInquiryItem {
  id: number;
  tracking_code: string;
  project_type: string;
  title: string;
  description: string;
  target_users: string;
  budget_range: string;
  timeline: string;
  contact_name: string;
  contact_method: string;
  contact_value: string;
  status: InquiryStatus;
  status_label: string;
  internal_notes: string;
  has_attachment: boolean;
  attachment_name: string;
  attachment_size: number;
  created_at: string;
  updated_at: string;
  messages?: InquiryMessage[];
}

export interface AdminInquiryListResponse {
  items: AdminInquiryItem[];
  total: number;
  counts: Record<string, number>;
}

export const STATUS_OPTIONS: { value: InquiryStatus; label: string }[] = [
  { value: 'new', label: '待沟通' },
  { value: 'reviewing', label: '需求评估' },
  { value: 'quoted', label: '已报价' },
  { value: 'in_progress', label: '开发中' },
  { value: 'delivered', label: '已交付' },
  { value: 'archived', label: '已归档' },
];

export const CONTACT_METHOD_LABELS: Record<string, string> = {
  wechat: '微信',
  phone: '电话',
  email: '邮箱',
  telegram: 'Telegram',
  other: '其他',
};
