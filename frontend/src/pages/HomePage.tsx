import {
  ArrowRight,
  AudioLines,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleUserRound,
  FileVideo,
  Gauge,
  Globe2,
  GraduationCap,
  Headphones,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  MonitorUp,
  MousePointer2,
  Network,
  ScreenShare,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePageTitle } from '../components/PageTitle';

const PRIMARY_LINK = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-confirm px-5 text-sm font-semibold text-white shadow-lg shadow-confirm/20 outline-none transition hover:bg-confirm-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg';
const SECONDARY_LINK = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-panel/70 px-5 text-sm font-semibold text-ink outline-none transition hover:border-ink-faint/70 hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg';

const FEATURES = [
  {
    icon: Video,
    title: '清晰稳定的视频会议',
    description: '720p 高清画面与 Opus 音频，打开浏览器即可沟通，无需下载和安装客户端。',
    accent: 'bg-confirm/15 text-link',
  },
  {
    icon: ScreenShare,
    title: '屏幕共享，表达更直观',
    description: '演示文档、产品界面或设计稿，共享画面自动成为会议焦点，移动端也能舒适查看。',
    accent: 'bg-go/15 text-success',
  },
  {
    icon: FileVideo,
    title: '会议录制与统一归档',
    description: '重要讨论完整留存，按会议查找录制文件，通过安全下载链接随时回看。',
    accent: 'bg-warn/15 text-warn-ink',
  },
  {
    icon: AudioLines,
    title: '弱网之下，声音优先',
    description: '自动感知网络质量，动态降低视频清晰度和码率，把有限带宽优先留给声音。',
    accent: 'bg-confirm/15 text-link',
  },
  {
    icon: KeyRound,
    title: '清晰的权限边界',
    description: '访客可直接入会，会议运营与高级系统设置分级授权，让管理更简单、更可控。',
    accent: 'bg-go/15 text-success',
  },
  {
    icon: Network,
    title: '开放接口，融入现有工作',
    description: '通过开放 API 与 Webhook 连接业务系统，让会议创建、开始和录制事件自动流转。',
    accent: 'bg-warn/15 text-warn-ink',
  },
];

const SCENARIOS = [
  {
    icon: Users,
    number: '01',
    title: '团队日常协作',
    description: '从晨会、项目评审到跨部门讨论，快速发起会议，让团队保持同一步调。',
    points: ['随机会议号与可选密码', '近期会议集中管理', '主持人锁定与结束会议'],
  },
  {
    icon: Headphones,
    number: '02',
    title: '客户沟通与演示',
    description: '客户无需注册或安装软件，点击邀请链接即可加入，专注于沟通本身。',
    points: ['浏览器直接入会', '高清屏幕共享', '重要内容录制留存'],
  },
  {
    icon: GraduationCap,
    number: '03',
    title: '培训与线上宣讲',
    description: '以演讲者视图突出分享内容，弱网时优先保留声音，让信息传递不中断。',
    points: ['焦点与网格布局', '大规模订阅保护', '会后回放与资料归档'],
  },
];

function SectionHeading({ eyebrow, title, description, id }: { eyebrow: string; title: string; description: string; id: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-link">{eyebrow}</p>
      <h2 id={id} className="mt-3 text-balance text-3xl font-bold tracking-tight text-ink sm:text-4xl">{title}</h2>
      <p className="mt-4 text-base leading-7 text-ink-dim">{description}</p>
    </div>
  );
}

function ProductPreview() {
  return (
    <figure className="relative m-0" role="img" aria-label="MeetingRoom 四方视频会议界面示意">
      <div aria-hidden="true" className="absolute -inset-8 rounded-full bg-confirm/15 blur-3xl" />
      <div aria-hidden="true" className="product-preview relative overflow-hidden rounded-2xl border border-line/90 shadow-2xl shadow-black/30">
        <div className="flex h-12 items-center gap-2 border-b border-line/80 bg-panel/90 px-4">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-confirm"><Video className="h-4 w-4 text-white" /></span>
          <span className="text-xs font-semibold text-ink">产品设计评审</span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-go/15 px-2 py-1 text-[10px] text-success"><span className="h-1.5 w-1.5 rounded-full bg-success" />会议进行中</span>
        </div>
        <div className="grid grid-cols-2 gap-2 p-2 sm:gap-3 sm:p-3">
          {[
            { name: '林然', role: '主持人', initials: 'LR', active: true },
            { name: '陈晨', role: '产品', initials: 'CC', active: false },
            { name: '周雨', role: '设计', initials: 'ZY', active: false },
            { name: '吴迪', role: '研发', initials: 'WD', active: false },
          ].map((person, index) => (
            <div key={person.name} className={`relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border ${person.active ? 'border-confirm' : 'border-line/70'} ${index % 2 === 0 ? 'bg-panel-2' : 'bg-bg'}`}>
              <div className="flex flex-col items-center gap-2">
                <span className={`flex h-12 w-12 items-center justify-center rounded-full text-sm font-semibold sm:h-16 sm:w-16 sm:text-lg ${person.active ? 'bg-confirm text-white' : 'bg-line/70 text-ink'}`}>{person.initials}</span>
                <span className="text-[10px] text-ink-faint">{person.role}</span>
              </div>
              <span className="absolute inset-x-2 bottom-2 flex items-center gap-1.5 rounded-md bg-bg/75 px-2 py-1 text-[10px] text-ink backdrop-blur"><AudioLines className={`h-3 w-3 ${person.active ? 'text-success' : 'text-ink-faint'}`} />{person.name}</span>
            </div>
          ))}
        </div>
        <div className="flex h-14 items-center justify-center gap-2 border-t border-line/80 bg-panel/90 px-3">
          {[AudioLines, Video, MonitorUp, CircleUserRound].map((Icon, index) => <span key={index} className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel-2 text-ink-dim"><Icon className="h-4 w-4" /></span>)}
          <span className="ml-1 flex h-8 items-center rounded-lg bg-danger px-3 text-[10px] font-semibold text-white">离开</span>
        </div>
      </div>
      <div aria-hidden="true" className="absolute -bottom-5 -left-3 hidden items-center gap-3 rounded-xl border border-line bg-panel/95 px-4 py-3 shadow-xl backdrop-blur sm:flex">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-go/15 text-success"><Gauge className="h-5 w-5" /></span>
        <span><span className="block text-xs font-semibold text-ink">网络状态良好</span><span className="mt-0.5 block text-[10px] text-ink-dim">音频优先 · 视频自适应</span></span>
      </div>
    </figure>
  );
}

export default function HomePage() {
  usePageTitle('');

  return (
    <div className="marketing-page">
      <section className="relative overflow-hidden border-b border-line/60" aria-labelledby="hero-title">
        <div aria-hidden="true" className="pointer-events-none absolute -left-40 top-10 h-96 w-96 rounded-full bg-confirm/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-go/5 blur-3xl" />
        <div className="marketing-container relative grid items-center gap-14 py-14 sm:py-20 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16 lg:py-24">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-confirm/30 bg-confirm/10 px-3 py-1.5 text-xs font-medium text-link">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />为现代团队打造的视频协作平台
            </div>
            <h1 id="hero-title" className="mt-6 text-balance text-4xl font-bold leading-[1.12] tracking-tight text-ink sm:text-5xl lg:text-[3.5rem]">
              连接团队，<br /><span className="text-link">让协作自然发生</span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-8 text-ink-dim sm:text-lg">
              无论身处何地，都能清晰相见、顺畅表达。MeetingRoom 将视频会议、屏幕共享、录制与权限管理融入一个简单可靠的工作空间。
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/console" className={PRIMARY_LINK}>立即发起会议<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
              <Link to="/join" className={SECONDARY_LINK}>加入会议<ChevronRight aria-hidden="true" className="h-4 w-4" /></Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-dim">
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-success" />无需下载客户端</span>
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-success" />访客入会无需注册</span>
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-success" />会议凭证自动生成</span>
            </div>
          </div>
          <ProductPreview />
        </div>
      </section>

      <section className="border-b border-line/60 bg-panel/25" aria-label="产品核心保障">
        <div className="marketing-container grid grid-cols-2 gap-x-4 gap-y-5 py-6 lg:grid-cols-4">
          {[
            [Globe2, '浏览器直接入会'],
            [ShieldCheck, '角色权限分级'],
            [AudioLines, '弱网音频优先'],
            [FileVideo, '会议录制归档'],
          ].map(([Icon, label]) => {
            const FeatureIcon = Icon as typeof Globe2;
            return <div key={label as string} className="flex items-center justify-center gap-2 text-center text-xs font-medium text-ink-dim sm:text-sm"><FeatureIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-link" />{label as string}</div>;
          })}
        </div>
      </section>

      <section id="product" tabIndex={-1} className="scroll-mt-4 outline-none" aria-labelledby="product-title">
        <div className="marketing-container py-16 sm:py-24">
          <SectionHeading id="product-title" eyebrow="一个平台，完整协作" title="从见面沟通，到会后续接" description="去掉复杂的配置与学习成本，把会议真正需要的能力放在恰到好处的位置。" />
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article key={feature.title} className="rounded-2xl border border-line/80 bg-panel/65 p-6 transition duration-200 hover:border-ink-faint/50 hover:bg-panel">
                  <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${feature.accent}`}><Icon aria-hidden="true" className="h-5 w-5" /></span>
                  <h3 className="mt-5 text-lg font-semibold text-ink">{feature.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-ink-dim">{feature.description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section id="scenarios" tabIndex={-1} className="scroll-mt-4 border-y border-line/60 bg-panel/25 outline-none" aria-labelledby="scenarios-title">
        <div className="marketing-container py-16 sm:py-24">
          <SectionHeading id="scenarios-title" eyebrow="为每一种相见而设计" title="一个会议空间，连接更多工作场景" description="无论是两个人的快速讨论，还是面向更多人的在线分享，都能获得一致、自然的体验。" />
          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {SCENARIOS.map((scenario) => {
              const Icon = scenario.icon;
              return (
                <article key={scenario.title} className="flex flex-col rounded-2xl border border-line/80 bg-bg/55 p-6 sm:p-7">
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-confirm/15 text-link"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                    <span className="font-mono text-sm text-ink-faint">{scenario.number}</span>
                  </div>
                  <h3 className="mt-6 text-xl font-semibold text-ink">{scenario.title}</h3>
                  <p className="mt-3 text-sm leading-6 text-ink-dim">{scenario.description}</p>
                  <ul className="mt-6 flex flex-col gap-3 border-t border-line/70 pt-5 text-sm text-ink-dim">
                    {scenario.points.map((point) => <li key={point} className="flex items-center gap-2.5"><CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-success" />{point}</li>)}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section id="security" tabIndex={-1} className="scroll-mt-4 outline-none" aria-labelledby="security-title">
        <div className="marketing-container grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2 lg:gap-20">
          <div>
            <SectionHeading id="security-title" eyebrow="稳定、安全、收放自如" title="让技术适应网络，而不是让沟通等待" description="从参会者网络到服务端容量，多层策略共同保护会议体验；从访客入路到高级设置，每一步都有明确权限。" />
            <ul className="mt-8 grid gap-4 sm:grid-cols-2">
              {[
                [LockKeyhole, '随机会议凭证', '会议号碰撞重试，密码可按需开启'],
                [KeyRound, '分级权限管理', '运营与高级管理员职责分离'],
                [ShieldCheck, '安全媒体传输', 'WebRTC 加密与租户会议隔离'],
                [LayoutDashboard, '集中会议控制', '锁定、结束、录制与用量管理'],
              ].map(([Icon, title, description]) => {
                const ItemIcon = Icon as typeof LockKeyhole;
                return <li key={title as string} className="flex gap-3"><ItemIcon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-link" /><div><h3 className="text-sm font-semibold text-ink">{title as string}</h3><p className="mt-1 text-xs leading-5 text-ink-dim">{description as string}</p></div></li>;
              })}
            </ul>
          </div>
          <div className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel sm:p-7">
            <div className="flex items-center gap-3 border-b border-line/70 pb-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-go/15 text-success"><Gauge aria-hidden="true" className="h-5 w-5" /></span>
              <div><h3 className="font-semibold text-ink">智能媒体策略</h3><p className="mt-0.5 text-xs text-ink-dim">根据设备和网络状况动态调整</p></div>
            </div>
            <div className="mt-5 flex flex-col gap-3">
              <div className="flex items-center gap-4 rounded-xl border border-go/25 bg-go/10 p-4">
                <AudioLines aria-hidden="true" className="h-5 w-5 shrink-0 text-success" />
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-ink">声音始终优先</h4><span className="text-xs font-medium text-success">高优先级</span></div><p className="mt-1 text-xs text-ink-dim">Opus 单声道 · 丢包冗余 · 静音检测</p></div>
              </div>
              <div className="flex items-center gap-4 rounded-xl border border-line bg-bg/50 p-4">
                <Video aria-hidden="true" className="h-5 w-5 shrink-0 text-link" />
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-ink">画面按需调整</h4><span className="text-xs font-medium text-link">180p–720p</span></div><p className="mt-1 text-xs text-ink-dim">多清晰度发布 · 按需订阅 · 弱网降档</p></div>
              </div>
              <div className="flex items-center gap-4 rounded-xl border border-line bg-bg/50 p-4">
                <Network aria-hidden="true" className="h-5 w-5 shrink-0 text-warn-ink" />
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-ink">带宽公平共享</h4><span className="text-xs font-medium text-warn-ink">多层配额</span></div><p className="mt-1 text-xs text-ink-dim">单路码率约束 · 订阅上限 · 节点容量保护</p></div>
              </div>
            </div>
            <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-ink-faint"><Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />未使用的数据发布默认关闭，避免会议通道被用于大文件传输。</p>
          </div>
        </div>
      </section>

      <section className="border-y border-line/60 bg-panel/25" aria-labelledby="steps-title">
        <div className="marketing-container py-16 sm:py-20">
          <SectionHeading id="steps-title" eyebrow="三步开始" title="把复杂留给系统，把简单留给每个人" description="从发起到加入，没有繁琐流程，也没有设备门槛。" />
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              [CalendarPlus, '创建会议', '登录控制台，填写主题并生成安全的会议凭证。'],
              [MousePointer2, '分享邀请', '复制会议链接与会议号，按需附上密码后发送。'],
              [Globe2, '浏览器加入', '参会者打开链接，填写姓名即可开始沟通。'],
            ].map(([Icon, title, description], index) => {
              const StepIcon = Icon as typeof CalendarPlus;
              return <li key={title as string} className="relative flex gap-4"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-confirm/15 text-link"><StepIcon aria-hidden="true" className="h-5 w-5" /></span><div><span className="text-xs font-semibold text-link">步骤 {index + 1}</span><h3 className="mt-1 font-semibold text-ink">{title as string}</h3><p className="mt-2 text-sm leading-6 text-ink-dim">{description as string}</p></div></li>;
            })}
          </ol>
        </div>
      </section>

      <section className="marketing-container py-16 sm:py-24" aria-labelledby="cta-title">
        <div className="relative overflow-hidden rounded-3xl border border-confirm/30 bg-confirm/10 px-6 py-12 text-center sm:px-12 sm:py-16">
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-64 w-96 -translate-x-1/2 -translate-y-1/2 rounded-full bg-confirm/20 blur-3xl" />
          <div className="relative mx-auto max-w-2xl">
            <h2 id="cta-title" className="text-balance text-3xl font-bold tracking-tight text-ink sm:text-4xl">准备好开始下一场会议了吗？</h2>
            <p className="mt-4 text-base leading-7 text-ink-dim">创建你的会议空间，或者直接加入一场正在等待你的讨论。</p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to="/console" className={PRIMARY_LINK}>进入会议控制台<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
              <Link to="/join" className={SECONDARY_LINK}>我有会议号</Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-line/60 bg-panel/25">
        <div className="marketing-container grid gap-8 py-10 sm:grid-cols-[1fr_auto] sm:items-start">
          <div>
            <Link to="/" className="inline-flex min-h-11 items-center gap-2.5" aria-label="MeetingRoom 首页"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-confirm"><Video aria-hidden="true" className="h-5 w-5 text-white" /></span><span className="font-bold text-ink">MeetingRoom</span></Link>
            <p className="mt-3 max-w-sm text-sm leading-6 text-ink-dim">简单、清晰、可靠的企业视频协作，让每一次沟通都有价值。</p>
          </div>
          <nav className="grid grid-cols-2 gap-x-10 gap-y-3 text-sm sm:grid-cols-3" aria-label="页脚导航">
            <a href="#product" className="text-link">产品能力</a>
            <a href="#scenarios" className="text-link">使用场景</a>
            <a href="#security" className="text-link">安全与稳定性</a>
            <Link to="/console" className="text-link">会议控制台</Link>
            <Link to="/console/history" className="text-link">会议历史</Link>
            <Link to="/guide" className="text-link">系统管理</Link>
          </nav>
        </div>
        <div className="border-t border-line/50"><div className="marketing-container py-4 text-xs text-ink-faint">© {new Date().getFullYear()} MeetingRoom. 为每一次相见而生。</div></div>
      </footer>
    </div>
  );
}
