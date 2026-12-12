import { EN } from './en';

export type Language = 'zh' | 'en';
type Values = Record<string, string | number>;
let currentLanguage: Language = 'zh';

export function setCurrentLanguage(language: Language): void {
  currentLanguage = language;
}

const PATTERNS: [RegExp, (...groups: string[]) => string][] = [
  [/^(\d+) 条未读(?:聊天)?消息$/, (count) => `${count} unread messages`],
  [/^(\d+) 项未读(?:投票或签到|活动)$/, (count) => `${count} unread activities`],
  [/^(\d+) 人已选$/, (count) => `${count} selected`],
  [/^(\d+) 人$/, (count) => `${count} people`],
  [/^参会者 (\d+)$/, (count) => `Participants ${count}`],
  [/^共 (\d+) 条记录$/, (count) => `${count} records`],
  [/^本页 (\d+) 条 · 第 (\d+) 页$/, (count, page) => `${count} records · Page ${page}`],
  [/^第 (\d+) 页 · 每页 (\d+) 场$/, (page, count) => `Page ${page} · ${count} per page`],
  [/^第 (\d+) 页$/, (page) => `Page ${page}`],
  [/^已添加 (\d+) 位参会人，邀请邮件将自动发送。$/, (count) => `${count} participants added. Invitations will be emailed automatically.`],
  [/^(.+) 的快速会议$/, (name) => `${name}'s quick meeting`],
  [/^会议 (\d{9})$/, (code) => `Meeting ${code}`],
  [/^会议设置 · (\d{9})$/, (code) => `Meeting settings · ${code}`],
  [/^会议提醒：(.+)$/, (title) => `Meeting reminder: ${title}`],
  [/^会议主题：([\s\S]+)$/, (title) => `Meeting topic: ${title}`],
  [/^会议号：(\d+)$/, (code) => `Meeting ID: ${code}`],
  [/^会议密码：(.+)$/, (password) => `Meeting password: ${password}`],
  [/^会议说明：([\s\S]+)$/, (description) => `Description: ${description}`],
  [/^快速加入：(.+)$/, (url) => `Join now: ${url}`],
  [/^链接：(.+)$/, (url) => `Link: ${url}`],
  [/^密码：(.+)$/, (password) => `Password: ${password}`],
  [/^复制：([\s\S]+)$/, (value) => `Copy: ${value}`],
  [/^账号菜单：(.+)$/, (name) => `Account menu: ${name}`],
  [/^移除 (.+)$/, (name) => `Remove ${name}`],
  [/^关闭 (.+) 提醒$/, (title) => `Dismiss reminder: ${title}`],
  [/^当前时间 (.+) (.+)$/, (date, time) => `Current time: ${date} ${time}`],
  [/^(.+)，纯语音参会$/, (name) => `${name}, audio-only participant`],
  [/^(.+)，点击查看服务器延迟$/, (label) => `${translate(label)}. Click to view server latency`],
  [/^停止录制，已录制 (.+)$/, (duration) => `Stop recording, recorded ${duration}`],
  [/^停止并保存录制 · (.+)$/, (duration) => `Stop and save recording · ${duration}`],
  [/^邀请 (.+) 开启麦克风$/, (name) => `Invite ${name} to unmute`],
  [/^将主持人转让给 (.+)$/, (name) => `Transfer host to ${name}`],
  [/^发送表情 (.+)$/, (emoji) => `Send emoji ${emoji}`],
  [/^选项 (\d+)$/, (index) => `Option ${index}`],
  [/^删除选项 (\d+)$/, (index) => `Delete option ${index}`],
  [/^选择了选项 (\d+)$/, (index) => `Selected option ${index}`],
  [/^选择选项 (\d+)$/, (index) => `Choose option ${index}`],
  [/^标记颜色 (.+)$/, (name) => `Annotation color ${translate(name)}`],
  [/^最多 (\d+) 人 · 主持人 (.+)$/, (count, name) => `Up to ${count} participants · Host ${name}`],
  [/^删除后将不再向 (.+) 推送事件。$/, (url) => `Events will no longer be sent to ${url}.`],
  [/^密钥“(.+)”将立即失效，使用它的集成可能无法继续调用接口。$/, (name) => `“${name}” will stop working immediately. Integrations using it may no longer be able to call the API.`],
  [/^将删除“(.+)”。已有用量记录的模型只能停用，不能删除。$/, (name) => `Delete “${name}”. Models with usage records can only be disabled.`],
  [/^会议 (\d{9}) 的录制将立即从清单隐藏，原文件会在 90 天后自动永久清除。$/, (code) => `The recording for meeting ${code} will be hidden now and permanently deleted after 90 days.`],
  [/^测试邮件已发送至 (.+)$/, (email) => `Test email sent to ${email}`],
  [/^连接成功，模型 (.+) 返回：([\s\S]+)$/, (model, content) => `Connected. Model ${model} returned: ${content}`],
  [/^连接成功：POST (\S+) → HTTP (\d+)（(\d+) ms），模型 (.+) 返回：([\s\S]+)$/, (url, status, latency, model, content) => `Connected: POST ${url} → HTTP ${status} (${latency} ms). Model ${model} returned: ${content}`],
  [/^转录连接成功：POST (\S+) → HTTP (\d+)（(\d+) ms）$/, (url, status, latency) => `Transcription connected: POST ${url} → HTTP ${status} (${latency} ms)`],
  [/^(AI 对话|语音转录)连接失败：([\s\S]+)$/, (purpose, detail) => `${purpose === 'AI 对话' ? 'Chat' : 'Transcription'} connection failed: ${detail}`],
  [/^POST (\S+) 请求失败: (.+)$/, (url, detail) => `POST ${url} failed: ${detail}`],
  [/^检测到 (\d+) 个模型，可选择或直接输入$/, (count) => `${count} models detected. Select one or enter an ID manually.`],
  [/^(\d+) 个房间$/, (count) => `${count} rooms`],
  [/^(\d+) 个进行中的录制$/, (count) => `${count} active recordings`],
  [/^存储桶 (.+)$/, (name) => `Bucket ${name}`],
  [/^(\d+) 帧$/, (count) => `${count} fps`],
  [/^(\d+) 秒$/, (count) => `${count} seconds`],
  [/^0 使用服务商默认值 (\d+) 秒$/, (count) => `0 uses the provider default of ${count}s`],
  [/^打开参会者列表，当前 (\d+) 人$/, (count) => `Open participants, currently ${count}`],
  [/^(取消)?订阅 (.+)$/, (cancel, event) => `${cancel ? 'Unsubscribe from' : 'Subscribe to'} ${event}`],
  [/^版本 (.+)$/, (version) => `Version ${version}`],
  [/^(\d+) 票$/, (count) => `${count} votes`],
  [/^(\d+) 票 · (\d+)%$/, (count, percentage) => `${count} votes · ${percentage}%`],
  [/^(.+) 发起 · 单选$/, (name) => `${name} started · Single choice`],
  [/^剩余 (\d+) 秒$/, (count) => `${count} seconds remaining`],
  [/^已签到 (\d+) 人$/, (count) => `${count} checked in`],
  [/^编辑 (.+) 的资料$/, (name) => `Edit ${name}'s profile`],
  [/^重置 (.+) 的密码$/, (name) => `Reset ${name}'s password`],
  [/^(\d+) 个$/, (count) => `${count} annotations`],
  [/^全局快捷键 (.+) 被占用，请关闭冲突程序后重启标注助手$/, (shortcut) => `Global shortcut ${shortcut} is already in use. Close the conflicting app and restart the annotation assistant.`],
  [/^(\d+) 条$/, (count) => `${count} messages`],
];

export function translate(text: string, values: Values = {}, language: Language = currentLanguage): string {
  let template = language === 'en' ? EN[text] ?? text : text;
  if (language === 'en' && template === text && !EN[text]) {
    for (const [pattern, format] of PATTERNS) {
      const match = text.match(pattern);
      if (match) {
        template = format(...match.slice(1));
        break;
      }
    }
  }
  if (language === 'en' && text.startsWith("BODY='")) {
    template = template.replace('"周例会"', '"Weekly review"').replace('"张三"', '"Zhang San"');
  }
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => String(values[key] ?? `{${key}}`));
}

export function translateError(text: string): string {
  const translated = translate(text);
  return currentLanguage === 'en' && translated === text && /[\u3400-\u9fff]/.test(text) ? 'Something went wrong. Please try again.' : translated;
}
