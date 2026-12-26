const pdfParseModule = require('pdf-parse');
const pdfParse = typeof pdfParseModule === 'function' ? pdfParseModule : (pdfParseModule.default || pdfParseModule);
const mammoth = require('mammoth');
const fs = require('fs');
const AIChat = require('../models/AIChat');
const { safeAIRequest, safeAIStream, prompts } = require('../utils/aiHelpers');
const { isValidObjectId, isSafeRemoteUrl, clampInt } = require('../utils/validators');

// ── Bounded In-Memory Stores with TTL Eviction ──────────────────────────────
global.pdfStore = global.pdfStore || {};
global.quizStore = global.quizStore || {};

const MAX_STORE_ENTRIES = 200;
const STORE_TTL_MS = 2 * 60 * 60 * 1000;

const pruneStore = (store, timeField) => {
  const cutoff = Date.now() - STORE_TTL_MS;
  const keys = Object.keys(store);
  for (const id of keys) {
    const ts = new Date(store[id][timeField]).getTime();
    if (!Number.isFinite(ts) || ts < cutoff) delete store[id];
  }
  // FIFO cap if still over limit
  const remaining = Object.keys(store);
  if (remaining.length > MAX_STORE_ENTRIES) {
    remaining
      .sort((a, b) => new Date(store[a][timeField]).getTime() - new Date(store[b][timeField]).getTime())
      .slice(0, remaining.length - MAX_STORE_ENTRIES)
      .forEach((id) => delete store[id]);
  }
};

// Auto-purge both pdfStore and quizStore every 30 min (prevents unbounded RAM leak)
const purgeTimer = setInterval(() => {
  pruneStore(global.pdfStore, 'uploadedAt');
  pruneStore(global.quizStore, 'createdAt');
}, 30 * 60 * 1000);
purgeTimer.unref?.(); // Don't block graceful shutdown

// Helper for safe SSE streaming with client-disconnect detection
const streamSSE = async (req, res, prompt, image = null, errorMessage = 'Failed to process request.') => {
  let clientClosed = false;
  req.on('close', () => { clientClosed = true; });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const streamResult = await safeAIStream(prompt, image);
    for await (const chunk of streamResult.stream) {
      if (clientClosed || res.writableEnded) break;
      const text = chunk.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (text) res.write(`data: ${JSON.stringify({ text })}\n\n`);
    }
    if (!clientClosed && !res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  } catch (err) {
    console.error('SSE AI stream error:', err.message);
    if (!res.writableEnded && !clientClosed) {
      res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
      res.end();
    }
  }
};

// ═══════════════════════════════════════════════════════════
// 1️⃣  NOTE SUMMARIZER
// ═══════════════════════════════════════════════════════════
exports.summarizeNotes = async (req, res) => {
  try {
    const { text, type = 'balanced', image } = req.body;
    if (!text && !image) {
      return res.status(400).json({ success: false, message: 'Please provide at least 50 characters or an image.' });
    }
    const summary = await safeAIRequest(prompts.summarize(text || 'Summarize the attached image', type), null, image);
    res.json({ success: true, summary, type, generatedAt: new Date() });
  } catch (err) {
    console.error('Summarize error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to summarize. Please try again.', error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════
// 2️⃣  PDF CHAT (RAG)
// ═══════════════════════════════════════════════════════════
exports.uploadPDF = async (req, res) => {
  let localTempPath = null;
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });

    let fileBuffer;
    if (req.file.path.startsWith('http')) {
      if (!isSafeRemoteUrl(req.file.path)) {
        return res.status(400).json({ success: false, message: 'Invalid uploaded file URL' });
      }
      const response = await fetch(req.file.path, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Failed to fetch file: ${response.statusText}`);
      const arrayBuffer = await response.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
    } else {
      localTempPath = req.file.path;
      fileBuffer = fs.readFileSync(req.file.path);
    }

    let fileText = '';
    let numPages = 1;
    const ext = (req.file.originalname || '').toLowerCase().split('.').pop();

    if (ext === 'pdf') {
      const pdfData = await pdfParse(fileBuffer);
      fileText = pdfData.text;
      numPages = pdfData.numpages;
    } else if (ext === 'docx') {
      const result = await mammoth.extractRawText({ buffer: fileBuffer });
      fileText = result.value;
    } else if (['txt', 'md'].includes(ext)) {
      fileText = fileBuffer.toString('utf8');
    } else {
      return res.status(400).json({ success: false, message: 'Unsupported file type. Please upload PDF, DOCX, TXT, or MD.' });
    }

    pruneStore(global.pdfStore, 'uploadedAt');
    const fileId = `file_${Date.now()}_${req.user._id}`;
    global.pdfStore[fileId] = {
      filename: req.file.originalname,
      text: fileText.substring(0, 50000),
      uploadedBy: req.user._id,
      uploadedAt: new Date(),
      pages: numPages,
      type: ext,
    };

    res.json({ success: true, message: 'File uploaded successfully', pdfId: fileId, pages: numPages, filename: req.file.originalname });
  } catch (err) {
    console.error('File upload error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to upload file', error: err.message });
  } finally {
    if (localTempPath && fs.existsSync(localTempPath)) {
      try { fs.unlinkSync(localTempPath); } catch { /* ignore */ }
    }
  }
};

exports.chatWithPDF = async (req, res) => {
  const { pdfId, question } = req.body;
  if (!pdfId || !question) return res.status(400).json({ success: false, message: 'Provide pdfId and question' });

  const pdf = global.pdfStore?.[pdfId];
  if (!pdf) return res.status(404).json({ success: false, message: 'PDF not found. Please re-upload.' });
  if (pdf.uploadedBy.toString() !== req.user._id.toString()) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }

  await streamSSE(req, res, prompts.pdfChat(question, pdf.text), null, 'Failed to process question');
};

exports.getPDFList = async (req, res) => {
  try {
    const userPDFs = Object.entries(global.pdfStore || {})
      .filter(([, pdf]) => pdf.uploadedBy.toString() === req.user._id.toString())
      .map(([id, pdf]) => ({ id, filename: pdf.filename, pages: pdf.pages, uploadedAt: pdf.uploadedAt }));
    res.json({ success: true, pdfs: userPDFs, total: userPDFs.length });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch PDFs' });
  }
};

exports.deletePDF = async (req, res) => {
  try {
    const { pdfId } = req.params;
    const pdf = global.pdfStore?.[pdfId];
    if (!pdf) return res.status(404).json({ success: false, message: 'PDF not found' });
    if (pdf.uploadedBy.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    delete global.pdfStore[pdfId];
    res.json({ success: true, message: 'PDF deleted successfully' });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to delete PDF' });
  }
};

// ═══════════════════════════════════════════════════════════
// 3️⃣  QUIZ GENERATOR
// ═══════════════════════════════════════════════════════════
exports.generateQuiz = async (req, res) => {
  try {
    const { text, difficulty = 'medium', image } = req.body;
    const numQuestions = clampInt(req.body.numQuestions, 5, 1, 20);
    if (!text && !image) {
      return res.status(400).json({ success: false, message: 'Please provide at least 100 characters or an image.' });
    }

    const raw = await safeAIRequest(
      prompts.quiz(text || 'Generate quiz from the attached image', numQuestions, difficulty),
      null,
      image
    );
    const jsonMatch = String(raw || '').match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('AI did not return valid quiz JSON');

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('AI returned an empty or invalid quiz');
    }

    const quizData = parsed.filter(
      (q) => q && typeof q.question === 'string' && Array.isArray(q.options) && q.options.length >= 2 && q.correctAnswer
    );
    if (quizData.length === 0) throw new Error('Quiz questions were malformed');

    pruneStore(global.quizStore, 'createdAt');
    const quizId = `quiz_${Date.now()}_${req.user._id}`;
    global.quizStore[quizId] = { quiz: quizData, createdAt: Date.now(), userId: req.user._id.toString() };

    res.json({ success: true, quizId, quiz: quizData, totalQuestions: quizData.length, difficulty, generatedAt: new Date() });
  } catch (err) {
    console.error('Generate quiz error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate quiz. Please try again.', error: err.message });
  }
};

exports.evaluateQuiz = async (req, res) => {
  try {
    const { quizId, answers } = req.body;
    if (!quizId || !answers || (typeof answers !== 'object' && !Array.isArray(answers))) {
      return res.status(400).json({ success: false, message: 'Provide quizId and answers' });
    }

    const session = global.quizStore?.[quizId];
    if (!session) return res.status(404).json({ success: false, message: 'Quiz session expired. Generate a new quiz.' });
    if (session.userId !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const { quiz } = session;
    if (!quiz.length) return res.status(400).json({ success: false, message: 'Quiz has no questions' });

    let correctCount = 0;
    const results = quiz.map((q, idx) => {
      const isCorrect = answers[idx] === q.correctAnswer;
      if (isCorrect) correctCount++;
      return {
        questionIndex: idx,
        question: q.question,
        userAnswer: answers[idx],
        correctAnswer: q.correctAnswer,
        isCorrect,
        explanation: q.explanation,
      };
    });

    const score = Math.round((correctCount / quiz.length) * 100);
    delete global.quizStore[quizId];

    res.json({
      success: true,
      score,
      correctCount,
      totalQuestions: quiz.length,
      results,
      performance: score >= 80 ? 'Excellent 🎉' : score >= 60 ? 'Good 👍' : 'Needs Improvement 📚',
    });
  } catch (err) {
    console.error('Evaluate quiz error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to evaluate quiz' });
  }
};

// ═══════════════════════════════════════════════════════════
// 4️⃣  DOUBT SOLVER — Ask AI (Streaming)
// ═══════════════════════════════════════════════════════════
exports.solveDoubt = async (req, res) => {
  const { question, context = 'general', language = 'english', image } = req.body;
  if (!question && !image) {
    return res.status(400).json({ success: false, message: 'Please provide a valid question or an image' });
  }
  await streamSSE(
    req,
    res,
    prompts.askAI(question || 'Explain the attached image', context, language),
    image,
    'Failed to process your doubt. Please try again.'
  );
};

// ═══════════════════════════════════════════════════════════
// 5️⃣  CODE EXPLAINER
// ═══════════════════════════════════════════════════════════
exports.explainCode = async (req, res) => {
  try {
    const { code, language = 'auto' } = req.body;
    if (!code || typeof code !== 'string' || code.trim().length < 10) {
      return res.status(400).json({ success: false, message: 'Please provide valid code to explain' });
    }
    const explanation = await safeAIRequest(prompts.codeExplainer(code, language));
    res.json({ success: true, explanation, language, generatedAt: new Date() });
  } catch (err) {
    console.error('Code explain error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to explain code. Please try again.', error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════
// 6️⃣  STUDY ROADMAP
// ═══════════════════════════════════════════════════════════
exports.generateRoadmap = async (req, res) => {
  try {
    const { topic, duration = '4 weeks', level = 'beginner' } = req.body;
    if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
      return res.status(400).json({ success: false, message: 'Please provide a valid topic' });
    }
    const roadmap = await safeAIRequest(prompts.roadmap(topic, duration, level));
    res.json({ success: true, roadmap, topic, duration, level, generatedAt: new Date() });
  } catch (err) {
    console.error('Roadmap error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate roadmap. Please try again.', error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════
// 7️⃣  INTERVIEW PREP
// ═══════════════════════════════════════════════════════════
exports.interviewPrep = async (req, res) => {
  try {
    const { subject, role = 'student', type = 'technical' } = req.body;
    if (!subject || typeof subject !== 'string' || subject.trim().length < 3) {
      return res.status(400).json({ success: false, message: 'Please provide a valid subject' });
    }
    const questions = await safeAIRequest(prompts.interviewPrep(subject, role, type));
    res.json({ success: true, questions, subject, role, type, generatedAt: new Date() });
  } catch (err) {
    console.error('Interview prep error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate interview questions. Please try again.', error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════
// 🎤  STREAMING CHAT (Summarize, Explain, Roadmap)
// ═══════════════════════════════════════════════════════════
exports.chatStream = async (req, res) => {
  const { messages, mode = 'summarize', image } = req.body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ success: false, message: 'No messages provided' });
  }

  const lastMessage = messages[messages.length - 1] || {};
  const prompt = lastMessage.content || lastMessage.text || '';

  let finalPrompt = prompt;
  if (mode === 'summarize') finalPrompt = `Summarize the following notes:\n${prompt}`;
  else if (mode === 'explain') finalPrompt = `Explain this concept simply:\n${prompt}`;
  else if (mode === 'roadmap') finalPrompt = `Generate a study roadmap for: ${prompt}`;

  await streamSSE(req, res, finalPrompt, image, 'Failed to process your request. Please try again.');
};

// ═══════════════════════════════════════════════════════════
// 8️⃣  AI CHAT HISTORY
// ═══════════════════════════════════════════════════════════
exports.saveAIChat = async (req, res) => {
  try {
    const { chatId, mode, messages } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ success: false, message: 'messages array is required' });
    }

    // Strip any non-serializable fields (e.g. legacy mockComponent React nodes)
    const sanitizedMessages = messages.map((m) => ({
      id: m?.id,
      role: m?.role === 'user' ? 'user' : 'ai',
      text: typeof m?.text === 'string' ? m.text : '',
      files: Array.isArray(m?.files) ? m.files : [],
      mockComponent: m?.quizData ? { quizData: m.quizData } : undefined,
      createdAt: m?.createdAt || new Date(),
    }));

    let chat;
    if (chatId) {
      if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chatId' });
      chat = await AIChat.findOneAndUpdate(
        { _id: chatId, user: req.user._id },
        { messages: sanitizedMessages, mode: mode || 'summarize', updatedAt: Date.now() },
        { new: true }
      );
      if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });
    } else {
      const firstMsgText = sanitizedMessages[0]?.text || 'New Chat';
      const words = firstMsgText.split(/\s+/);
      const title = words.slice(0, 5).join(' ') + (words.length > 5 ? '...' : '');
      chat = await AIChat.create({
        user: req.user._id,
        title,
        mode: mode || 'summarize',
        messages: sanitizedMessages,
      });
    }

    res.json({ success: true, chat });
  } catch (err) {
    console.error('Save AI chat error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to save chat', error: err.message });
  }
};

exports.getAIChats = async (req, res) => {
  try {
    const chats = await AIChat.find({ user: req.user._id })
      .select('_id title mode updatedAt createdAt')
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ success: true, chats });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch chats' });
  }
};

exports.getAIChat = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.chatId)) return res.status(400).json({ success: false, message: 'Invalid chatId' });
    const chat = await AIChat.findOne({ _id: req.params.chatId, user: req.user._id }).lean();
    if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });
    res.json({ success: true, chat });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch chat' });
  }
};

module.exports = exports;
