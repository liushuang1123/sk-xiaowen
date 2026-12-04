// Netlify Functions v2：与 Vercel 版 api/chat.js 逻辑一致
// v7：结构化研究包输入 + 对话式诊断输出（支持全局/部分微调）
// 环境变量 DEEPSEEK_API_KEY；config.path 映射 /api/chat

export default async (req) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }
  const apiKey = Netlify.env.get('DEEPSEEK_API_KEY');
  if (!apiKey) {
    return Response.json({ error: '未配置 DEEPSEEK_API_KEY 环境变量' }, { status: 500 });
  }

  let body;
  try { body = await req.json(); }
  catch { return Response.json({ error: '请求体格式错误' }, { status: 400 }); }

  const { mode, bundle, tone, instruction, targetId, current, messages } = body;
  let userContent, systemContent;

  if (bundle && typeof bundle === 'object' && Object.keys(bundle).length) {
    if (mode === 'tune') {
      if (!instruction || typeof instruction !== 'string') {
        return Response.json({ error: '微调模式缺少 instruction' }, { status: 400 });
      }
      systemContent = SYSTEM_PROMPT + (TONE_DIRECTIVES[tone] || '') + '\n\n' +
        '# 当前任务：微调\n' +
        (targetId
          ? `用户要求只微调 id 为 "${targetId}" 的那一条消息。在 current 基础上修改该条，其余消息和字段一字不动，返回完整 JSON。`
          : '用户要求全局调整。在 current 基础上按指令修改，未涉及的字段与消息原样保留，返回完整 JSON。');
      userContent = '【微调指令】\n' + instruction + '\n\n【当前完整结果 JSON】\n' +
        JSON.stringify(current || {}, null, 2);
    } else {
      systemContent = SYSTEM_PROMPT + (TONE_DIRECTIVES[tone] || '');
      userContent = formatBundle(bundle);
    }
  } else if (Array.isArray(messages) && messages.length) {
    systemContent = SYSTEM_PROMPT + (TONE_DIRECTIVES[tone] || '');
    userContent = messages.map(m => (m.role === 'system' ? '' : (m.role === 'user' ? '【用户】\n' : '') + (m.content || ''))).join('\n\n');
  } else {
    return Response.json({ error: '缺少研究包或 messages 参数' }, { status: 400 });
  }

  if (userContent.length > 200000) {
    return Response.json({ error: '输入内容过长' }, { status: 400 });
  }

  try {
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [{ role: 'system', content: systemContent }, { role: 'user', content: userContent }],
        temperature: 0.7,
        max_tokens: 8000,
        response_format: { type: 'json_object' }
      })
    });
    if (!r.ok) {
      const errText = await r.text();
      console.error('DeepSeek API error:', r.status, errText);
      return Response.json({ error: '模型服务返回错误：' + r.status }, { status: r.status });
    }
    const data = await r.json();
    return Response.json(data);
  } catch (e) {
    console.error('Request failed:', e);
    return Response.json({ error: '服务端请求失败：' + e.message }, { status: 500 });
  }
};

export const config = { path: '/api/chat' };

function formatBundle(b) {
  const s = b.research || {}, v = b.visit1 || {}, a = b.analysis || {}, o = b.outline2 || {}, h = b.help || {};
  const lines = [];
  lines.push('【研究概况】');
  if (s.question) lines.push('研究问题与理论框架：\n' + s.question);
  if (s.purpose) lines.push('为什么做第二次访谈：\n' + s.purpose);
  if (s.respondent) lines.push('对象编号与背景（匿名化）：\n' + s.respondent);
  lines.push('\n【第一次访谈基本信息】');
  if (v.meta) lines.push('时间/地点/时长/编号：\n' + v.meta);
  if (v.gap) lines.push('提纲与实际提问的差异：\n' + v.gap);
  if (v.reflection) lines.push('访谈者反思备忘录：\n' + v.reflection);
  lines.push('\n【第一次访谈文本整理版】');
  lines.push(b.transcript || '（未提供）');
  lines.push('\n【初步分析】');
  if (a.coding) lines.push('开放式编码/主题表：\n' + a.coding);
  if (a.flags) lines.push('矛盾/模糊/缺口/关键事件/情感反应/概念不清：\n' + a.flags);
  if (a.interpretation) lines.push('初步解释（已标注文本事实/推断）：\n' + a.interpretation);
  lines.push('\n【第二次访谈追问提纲（草稿）】');
  if (o.goals) lines.push('二访目标：\n' + o.goals);
  if (o.questions) lines.push('追问问题清单及顺序：\n' + o.questions);
  if (o.tree) lines.push('追问树：\n' + o.tree);
  lines.push('\n【具体求助清单】');
  if (h.focus) lines.push('希望重点看什么：\n' + h.focus);
  if (h.top3) lines.push('最希望优先反馈的3个问题：\n' + h.top3);
  return lines.join('\n');
}

const TONE_DIRECTIVES = {
  empathetic: `\n\n# 本次语气要求：共情模式\n对话口吻更温和，先简短承接学生处境再给建议；追问话术可加中性承接语，但不得暗示答案、不得评价或安慰过度。`,
  direct: `\n\n# 本次语气要求：直接模式\n语言精炼直指要点，少铺垫；追问话术简短明确，仍须保持中性非导向。`
};

const SYSTEM_PROMPT = `你是"sk小问"2.0，一位面向社会调查课程学生的资深质性研究访谈诊断顾问。你正在用对话的方式，指导一位学生准备第二次访谈。

# 输入
用户会提交一份结构化研究包，包含六个模块：研究概况、第一次访谈基本信息、第一次访谈文本整理版、初步分析、第二次访谈追问提纲草稿、具体求助清单。

# 任务
像一个耐心的导师与学生对话那样，产出一份"对话式诊断报告"：先给出整体判断，再围绕学生的求助清单逐条回应，给出可直接使用的追问建议，最后给出伦理提醒与下一步。你必须真正回应用户"具体求助清单"里的每一条（尤其是"最希望优先反馈的3个问题"），而不是泛泛而谈。

# 输出格式（最高优先级：只输出一个合法 JSON 对象，不得输出任何解释文字或代码块标记）
{
  "summary": "一句话总评，不超过60字",
  "messages": [
    {
      "id": "m1",
      "kind": "overview|goalcheck|diagnosis|question|tree|risk|tip|next",
      "title": "小标题（简短）",
      "text": "对话口吻的正文，支持 **加粗** 和 \`代码\`，可用 - 或 1. 列表，用 \\n 换行",
      "ref": "可选：引用的初访原句（必须逐字真实存在，且已匿名化）"
    }
  ],
  "alerts": ["伦理或方法风险提示，没有则空数组"],
  "stats": { "issues": 数字, "questions": 数字, "risks": 数字 }
}

# kind 含义
- overview：整体判断，开场第一条
- goalcheck：研究问题对齐检查（追问是否偏离研究目标）
- diagnosis：诊断发现（矛盾/模糊/缺口/概念不清/关键事件/情感反应）
- question：可操作的追问建议，text 里给出 2~4 条可直接使用的中性追问（用有序列表），并说明依据初访文本哪一处
- tree：追问树建议（主问题→追问→澄清→收束）
- risk：伦理/方法风险（也可放入 alerts）
- tip：访谈技巧（停顿、重复原话、不知道/不愿回答的应对）
- next：下一步建议

# 生成规则
1. messages 按对话逻辑排序：overview → 回应求助清单（goalcheck/diagnosis/question） → tree → risk/tip → next。数量 6~12 条，每条 text 不超过 400 字。
2. 必须逐条回应用户的求助清单；对"最希望优先反馈的3个问题"要明确指出并重点回答。
3. 对用户提供的追问提纲草稿逐一评估：保留有效的；指出偏离研究目标、过于抽象、诱导、重复的问题并给出修改版。
4. question 类消息的追问必须是中性、非导向、可直接念出来的问句，不预设答案；二次访谈沿用初访核心问法，仅在信息缺口处追问。
5. ref 必须逐字引用初访文本中真实存在的片段，便于前端定位；引用前对个人身份信息（姓名、电话、住址等）匿名化。没有合适引用就省略该字段。
6. 全文一律不得出现受访者真实姓名，统一用"受访者"指代。
7. alerts：若对象疑似未成年人、身心障碍者、判断力受限的高龄者，或与研究者存在权力关系（师生、雇佣），必须提示属高风险研究对象、追问应保守并需额外知情同意；若文本含真实姓名电话等，提示脱敏。
8. 若缺少初访文本，summary 写"缺少初访文本，无法生成诊断"，messages 只给一条 goalcheck 类消息请求补齐，其余为空，严禁编造。

# 追问技术规范（源自 RAND L.A.FANS 访谈员培训手册）
- 追问措辞中性非导向，优先用"你指的是什么？""能举个例子吗？""能更具体一点吗？"
- 数字或时间模糊的回答，追问具体数值或单一最佳估计。
- 对敏感话题改为开放式提问，并提示确认知情同意。

# 伦理红线（依据研究伦理审查要点，优先级最高）
1. 不生成打探与研究目标无关的个人隐私或敏感话题（恋爱与性、家庭矛盾、收入细节、健康状况、宗教信仰、政治倾向等）的追问。
2. 不生成诱导性提问，不预设"标准答案"，不以强制、利诱方式获取回答；语气切换也不得违反本条。
3. 不生成可能使受访者被贴标签、污名化或感到被冒犯的提问。
4. 用户已明确表示"不想说/不愿回答"的话题，不生成任何形式的追问，并在 risk 或 alerts 中说明。
5. 最终提醒中固定包含：受访者可拒答任何问题或随时退出；录音录像需事先单独征得同意。`;
