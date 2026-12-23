import type {
  AdminInquiryItem,
  AdminInquiryListResponse,
  CaseStudy,
  FaqItem,
  InquiryStatus,
  PricingItem,
  PublicInquiryDetail,
  PublicSiteData,
  ServiceItem,
  SiteProfile,
  WorkflowItem,
} from './types';

declare global {
  interface Window {
    __APP_CONFIG__?: {
      basePath?: string;
    };
  }
}

export function getBasePath(): string {
  const raw = window.__APP_CONFIG__?.basePath ?? '';
  if (!raw || raw === '/') return '';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

export function apiUrl(path: string): string {
  const bp = getBasePath();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${bp}${normalized}`;
}

export function toAppPath(route: string): string {
  const bp = getBasePath();
  if (!route || route === '/') return bp ? `${bp}/` : '/';
  const normalized = route.startsWith('/') ? route : `/${route}`;
  return `${bp}${normalized}`;
}

export function getCurrentRoute(): string {
  const bp = getBasePath();
  let pathname = window.location.pathname || '/';
  if (bp && pathname.startsWith(bp)) {
    pathname = pathname.slice(bp.length) || '/';
  }
  return pathname;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(apiUrl(path), {
    credentials: 'same-origin',
    ...init,
  });
  if (!resp.ok) {
    let message = `请求失败 (${resp.status})`;
    try {
      const data = await resp.json();
      if (typeof data?.detail === 'string') {
        message = data.detail;
      }
    } catch {
      // ignore json parse failure
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return resp.json() as Promise<T>;
}

export function formatDateTime(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const api = {
  getPublicSite: () => request<PublicSiteData>('/api/public/site'),

  submitInquiry: (formData: FormData) =>
    request<{
      tracking_code: string;
      status: InquiryStatus;
      status_label: string;
      title: string;
      project_type: string;
      budget_range: string;
      timeline: string;
      has_attachment: boolean;
      attachment_name: string;
      created_at: string;
    }>('/api/inquiries', { method: 'POST', body: formData }),

  getPublicInquiry: (code: string) =>
    request<PublicInquiryDetail>(`/api/inquiries/${encodeURIComponent(code.trim())}`),

  postClientMessage: (code: string, content: string) =>
    request(`/api/inquiries/${encodeURIComponent(code.trim())}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }),

  adminMe: () => request<{ id: number; username: string; updated_at: string }>('/api/admin/me'),

  adminLogin: (username: string, password: string) =>
    request<{ username: string }>('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),

  adminLogout: () => request('/api/admin/logout', { method: 'POST' }),

  adminChangePassword: (payload: {
    current_password: string;
    new_username?: string;
    new_password: string;
  }) =>
    request<{ username: string; updated_at: string }>('/api/admin/password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adminListInquiries: (status: string, q: string) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    return request<AdminInquiryListResponse>(`/api/admin/inquiries?${params.toString()}`);
  },

  adminGetInquiry: (id: number) => request<AdminInquiryItem>(`/api/admin/inquiries/${id}`),

  adminUpdateInquiry: (
    id: number,
    payload: { status?: InquiryStatus; internal_notes?: string; public_note?: string },
  ) =>
    request<AdminInquiryItem>(`/api/admin/inquiries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adminPostMessage: (id: number, content: string, is_public: boolean) =>
    request(`/api/admin/inquiries/${id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, is_public }),
    }),

  adminDeleteInquiry: (id: number) =>
    request(`/api/admin/inquiries/${id}`, { method: 'DELETE' }),

  adminUpdateSiteSection: (
    section: 'profile' | 'services' | 'workflow' | 'pricing' | 'faqs',
    data: SiteProfile | ServiceItem[] | WorkflowItem[] | PricingItem[] | FaqItem[],
  ) =>
    request(`/api/admin/site/${section}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  adminUploadQr: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ has_wechat_qr: boolean; filename: string }>('/api/admin/site/qr', {
      method: 'POST',
      body: fd,
    });
  },

  adminDeleteQr: () => request<{ has_wechat_qr: boolean }>('/api/admin/site/qr', { method: 'DELETE' }),

  adminListCases: () => request<CaseStudy[]>('/api/admin/cases'),

  adminCreateCase: (payload: Omit<CaseStudy, 'id' | 'created_at' | 'updated_at'>) =>
    request<CaseStudy>('/api/admin/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adminUpdateCase: (id: number, payload: Omit<CaseStudy, 'id' | 'created_at' | 'updated_at'>) =>
    request<CaseStudy>(`/api/admin/cases/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adminDeleteCase: (id: number) => request(`/api/admin/cases/${id}`, { method: 'DELETE' }),
};
