// GHL Sales Pipeline Agent Bot — Conversation Analyzer + Gmail Reporter
// Uses Google Gemini (FREE) for AI analysis
// npm install express node-fetch nodemailer @google/generative-ai dotenv

require('dotenv').config();
const express = require('express');
const nodemailer = require('nodemailer');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const app = express();
app.use(express.json());

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_FROM,
    pass: process.env.GMAIL_APP_PASSWORD,
  }
});

const TARGET_WORKFLOW = 'Sales Pipelie Agent Test';

function isTargetBot(payload) {
  const workflowName = payload.workflowName || payload.workflow_name || payload.name || '';
  return workflowName.toLowerCase().includes('sales pipelie agent test');
}

async function fetchMessages(conversationId) {
  const fetch = (await import('node-fetch')).default;
  const res = await fetch(
    `https://services.leadconnectorhq.com/conversations/${conversationId}/messages`,
    { headers: { Authorization: `Bearer ${process.env.GHL_API_KEY}`, Version: '2021-04-15' } }
  );
  const data = await res.json();
  return data.messages || [];
}

async function analyzeConversation(messages) {
  const convoText = messages
    .filter(m => m.body && m.body.trim())
    .map(m => `${m.direction === 'outbound' ? 'Bot' : 'User'}: ${m.body}`)
    .join('\n');
  if (!convoText.trim()) throw new Error('No conversation content to analyze.');
  const prompt = `Analyze this GHL sales bot conversation. Return ONLY JSON (no markdown):
{"overall_score":<1-10>,"clarity_score":<1-10>,"completeness_score":<1-10>,"conciseness_score":<1-10>,"overall_summary":"<2-3 sentences>","turns":[{"role":"<Bot or User>","text_snippet":"<80 chars>","quality_score":<1-10 or null>,"note":"<1 sentence or null>"}],"recommendations":"<suggestions, newline separated>"}
Conversation:
${convoText}`;
  const result = await model.generateContent(prompt);
  const raw = result.response.text().replace(/```json|```/g, '').trim();
  return JSON.parse(raw);
}

async function sendReportEmail(report, contactName, conversationId) {
  const emoji = report.overall_score >= 8 ? '✅' : report.overall_score >= 5 ? '⚠️' : '❌';
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;">
    <h2>GHL Bot Report ${emoji}</h2>
    <p>Workflow: <b>${TARGET_WORKFLOW}</b> | Contact: <b>${contactName||'Unknown'}</b></p>
    <p>Overall: ${report.overall_score}/10 | Clarity: ${report.clarity_score}/10 | Completeness: ${report.completeness_score}/10 | Conciseness: ${report.conciseness_score}/10</p>
    <h3>Summary</h3><p>${report.overall_summary}</p>
    <h3>Recommendations</h3><p>${report.recommendations.replace(/\n/g,'<br>')}</p>
    <p style="color:#bbb;font-size:11px;">ID: ${conversationId||'N/A'} | Powered by Gemini (Free)</p>
  </div>`;
  await transporter.sendMail({
    from: `"GHL Bot Analyzer" <${process.env.GMAIL_FROM}>`,
    to: process.env.GMAIL_TO,
    subject: `GHL Bot Report ${emoji} — Score ${report.overall_score}/10 — ${contactName||'Unknown'}`,
    html,
  });
}

app.post('/webhook/ghl-conversation', async (req, res) => {
  if (!isTargetBot(req.body)) {
    return res.json({ success: true, skipped: true });
  }
  const { conversationId, contactName, messages } = req.body;
  try {
    const msgs = messages || await fetchMessages(conversationId);
    if (!msgs.length) return res.json({ success: false, error: 'No messages' });
    const report = await analyzeConversation(msgs);
    await sendReportEmail(report, contactName, conversationId);
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/', (req, res) => {
  res.json({ status: 'GHL Bot Analyzer running ✅', workflow: TARGET_WORKFLOW });
});

app.listen(3000, () => console.log('Server running on port 3000'));
