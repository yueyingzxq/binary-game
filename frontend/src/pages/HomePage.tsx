import { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Globe,
  Layers,
  LayoutGrid,
  MessageSquare,
  Terminal,
} from 'lucide-react';
import type { PublicSiteData } from '../types';
import { InquiryWizard } from '../components/InquiryWizard';

interface HomePageProps {
  site: PublicSiteData;
  onOpenContact: () => void;
  onTrackCode: (code: string) => void;
}

function renderServiceIcon(icon: string) {
  switch (icon) {
    case 'terminal':
      return <Terminal size={20} />;
    case 'layout':
      return <LayoutGrid size={20} />;
    case 'globe':
      return <Globe size={20} />;
    case 'cpu':
      return <Cpu size={20} />;
    default:
      return <Layers size={20} />;
  }
}

export function HomePage({ site, onOpenContact, onTrackCode }: HomePageProps) {
  const { profile, services, workflow, pricing, faqs, cases, max_upload_mb } = site;
  const [activeCategory, setActiveCategory] = useState('全部');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const categories = ['全部', ...Array.from(new Set(cases.map((c) => c.category)))];
  const filteredCases =
    activeCategory === '全部' ? cases : cases.filter((c) => c.category === activeCategory);

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div>
      {/* Hero */}
      <section className="hero">
        <div className="container">
          <div className="hero-badge">
            <span className="status-dot" />
            <span>{profile.hero_badge || profile.availability_status}</span>
          </div>

          <h1 className="hero-title">{profile.hero_title}</h1>
          <p className="hero-desc">{profile.hero_desc}</p>

          <div className="hero-cta">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => scrollTo('inquiry')}>
              描述我的需求
              <ArrowRight size={17} />
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={onOpenContact}>
              <MessageSquare size={17} />
              直接聊一聊
            </button>
          </div>

          <div className="hero-highlights">
            <div className="highlight-item">
              <span className="highlight-label">1 对 1 直通开发者</span>
              <span className="highlight-sub">没有销售转述，把真实场景一次聊透</span>
            </div>
            <div className="highlight-item">
              <span className="highlight-label">AI 工程加速落地</span>
              <span className="highlight-sub">1–3 天可看原型，小项目 1–2 周上线</span>
            </div>
            <div className="highlight-item">
              <span className="highlight-label">源码私有化交付</span>
              <span className="highlight-sub">Docker + HTTPS 部署脚本与运维文档齐全</span>
            </div>
          </div>
        </div>
      </section>

      {/* Services */}
      <section id="services" className="section">
        <div className="container">
          <div className="section-header">
            <span className="section-eyebrow">What We Build</span>
            <h2 className="section-title">不做虚大的平台，只解决当下能省时间的事</h2>
            <p className="section-desc">
              个人与小微企业最值得定制的，往往是那些「现成软件太重、纯人工又太累」的中间地带。
            </p>
          </div>

          <div className="grid-2">
            {services.map((s) => (
              <div key={s.id} className="card">
                <div className="service-card-head">
                  <div className="service-icon">{renderServiceIcon(s.icon)}</div>
                  {s.typical_days && <span className="pill">{s.typical_days}</span>}
                </div>
                <h3 className="card-title">{s.title}</h3>
                {s.subtitle && <p className="card-subtitle">{s.subtitle}</p>}
                <p className="card-text">{s.description}</p>
                {s.examples?.length > 0 && (
                  <ul className="example-list">
                    {s.examples.map((ex) => (
                      <li key={ex}>
                        <Check size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                        <span>{ex}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section id="workflow" className="section">
        <div className="container">
          <div className="section-header">
            <span className="section-eyebrow">How It Works</span>
            <h2 className="section-title">每一步都透明，不用担心失联或返工</h2>
            <p className="section-desc">
              从第一次对谈到部署交接，所有边界、工期与费用都在写代码之前讲清楚。
            </p>
          </div>

          <div className="workflow-grid">
            {workflow.map((w) => (
              <div key={w.step} className="workflow-step">
                <div className="workflow-num">
                  <span>STEP {w.step}</span>
                  {w.duration && <span className="pill">{w.duration}</span>}
                </div>
                <h3 className="workflow-title">{w.title}</h3>
                <p className="workflow-desc">{w.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="section">
        <div className="container">
          <div className="section-header">
            <span className="section-eyebrow">Pricing Guide</span>
            <h2 className="section-title">参考预算区间，评估后再给准确报价</h2>
            <p className="section-desc">
              不同复杂度差异较大，以下区间帮你提前判断是否匹配。所有报价均按模块拆分，无隐藏收费。
            </p>
          </div>

          <div className="grid-3">
            {pricing.map((tier) => (
              <div key={tier.id} className={`card pricing-card ${tier.highlight ? 'highlighted' : ''}`}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <h3 className="card-title" style={{ margin: 0 }}>{tier.name}</h3>
                  {tier.highlight && <span className="pill pill-accent">最常见</span>}
                </div>
                <div className="pricing-price">{tier.price}</div>
                <div className="card-subtitle" style={{ marginBottom: 8 }}>{tier.duration}</div>
                <p className="card-text" style={{ marginBottom: 0 }}>{tier.summary}</p>
                <ul className="pricing-features">
                  {tier.features.map((feat) => (
                    <li key={feat}>
                      <Check size={15} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 3 }} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className={`btn ${tier.highlight ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ width: '100%' }}
                  onClick={() => scrollTo('inquiry')}
                >
                  聊聊这类需求
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Cases */}
      {cases.length > 0 && (
        <section id="cases" className="section">
          <div className="container">
            <div className="section-header">
              <span className="section-eyebrow">Selected Work</span>
              <h2 className="section-title">做过的真实场景与交付结果</h2>
              <p className="section-desc">
                不放花哨概念图，只看当时遇到了什么问题、怎么用最小成本解决的。
              </p>
            </div>

            {categories.length > 2 && (
              <div className="filter-bar">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`filter-pill ${activeCategory === cat ? 'active' : ''}`}
                    onClick={() => setActiveCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            <div className="grid-2">
              {filteredCases.map((c) => (
                <div key={c.id} className="card">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                    <span className="pill pill-accent">{c.category}</span>
                    <span className="pill">{c.client_type} · {c.delivery_days}</span>
                  </div>
                  <h3 className="card-title">{c.title}</h3>
                  <p className="case-block"><strong>背景痛点：</strong>{c.problem}</p>
                  <p className="case-block"><strong>解决方案：</strong>{c.solution}</p>
                  <p className="case-block"><strong>实际效果：</strong>{c.outcome}</p>
                  {c.tags?.length > 0 && (
                    <div className="case-tags">
                      {c.tags.map((tag) => (
                        <span key={tag} className="pill mono">{tag}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Inquiry Form */}
      <section id="inquiry" className="section">
        <div className="container">
          <div className="section-header">
            <span className="section-eyebrow">Start a Project</span>
            <h2 className="section-title">说说你现在的麻烦，我们一起看看怎么解</h2>
            <p className="section-desc">
              只需要 2 分钟。提交后会生成专属查询码，你随时可以查看评估状态和回复。
            </p>
          </div>
          <InquiryWizard maxUploadMb={max_upload_mb} onTrackCode={onTrackCode} />
        </div>
      </section>

      {/* FAQ */}
      {faqs.length > 0 && (
        <section id="faq" className="section">
          <div className="container">
            <div className="section-header">
              <span className="section-eyebrow">FAQ</span>
              <h2 className="section-title">合作前最常被问到的几个问题</h2>
            </div>

            <div className="faq-list">
              {faqs.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={faq.q} className="faq-item">
                    <button
                      type="button"
                      className="faq-q"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                    >
                      <span>{faq.q}</span>
                      {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                    {isOpen && <div className="faq-a">{faq.a}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
