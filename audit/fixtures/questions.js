// Spoken test questions. Each is rendered with text-to-speech (audit/lib/speech.js).
// expect: words the transcript must contain (most of them).
// answerAny: at least one of these words should appear in a relevant answer.
// answers: how many answers the app should show for the clip (0 for silence and noise).

const questions = [
    {
        id: 'short-concept',
        lean: true,
        voice: 'en-US-JennyNeural',
        parts: ['What is a closure in JavaScript?'],
        expect: 'closure JavaScript',
        answerAny: ['function', 'scope', 'variable', 'lexical'],
        answers: 1,
    },
    {
        id: 'indian-accent-tech',
        lean: true,
        voice: 'en-IN-PrabhatNeural',
        parts: ['Why did you choose Kafka over RabbitMQ for the event pipeline?'],
        expect: 'Kafka RabbitMQ event pipeline',
        answerAny: ['kafka', 'throughput', 'log', 'partition', 'replay'],
        answers: 1,
    },
    {
        id: 'british-behavioural-pauses',
        voice: 'en-GB-RyanNeural',
        parts: ['Tell me about a time you disagreed with your manager.', { pause: 900 }, 'How did you handle it,', { pause: 700 }, 'and what was the outcome?'],
        expect: 'disagreed manager handle outcome',
        answerAny: ['manager', 'disagree', 'data', 'outcome', 'situation'],
        answers: 1,
    },
    {
        id: 'casual-filler',
        voice: 'en-IN-NeerjaNeural',
        parts: ['Okay so, umm, what do you think about microservices versus a monolith for a small team?'],
        expect: 'microservices monolith small team',
        answerAny: ['monolith', 'microservice', 'team', 'complexity'],
        answers: 1,
    },
    {
        id: 'coding-ask',
        voice: 'en-US-AndrewNeural',
        parts: ['Can you write a function to reverse a linked list in Python?'],
        expect: 'function reverse linked list Python',
        answerAny: ['def', 'next', 'prev', 'node'],
        answers: 1,
    },
    {
        id: 'sales-pricing',
        voice: 'en-US-GuyNeural',
        parts: ['We have about fifty people on the team.', { pause: 600 }, 'What would pricing look like for fifty seats, and do you offer an annual discount?'],
        expect: 'pricing fifty seats annual discount',
        answerAny: ['seat', 'annual', 'discount', 'price', 'pricing'],
        answers: 1,
        profile: 'sales',
    },
    {
        id: 'cafe-babble-8db',
        voice: 'en-AU-NatashaNeural',
        parts: ['How would you design a rate limiter for a public API?'],
        expect: 'design rate limiter public API',
        answerAny: ['token', 'bucket', 'window', 'redis', 'limit'],
        noise: { type: 'babble', snrDb: 12 },
        answers: 1,
    },
    {
        id: 'fan-noise-5db',
        lean: true,
        voice: 'en-US-JennyNeural',
        parts: ['What is the difference between a process and a thread?'],
        expect: 'difference process thread',
        answerAny: ['memory', 'thread', 'process', 'share'],
        noise: { type: 'brown', snrDb: 5 },
        answers: 1,
    },
    {
        id: 'quiet-speaker',
        voice: 'en-GB-SoniaNeural',
        parts: ['Explain what a database index is.'],
        expect: 'database index',
        answerAny: ['lookup', 'search', 'b-tree', 'btree', 'faster', 'column'],
        volume: 0.12,
        answers: 1,
    },
    {
        id: 'back-to-back',
        voice: 'en-US-GuyNeural',
        parts: ['What is a REST API?', { pause: 7000 }, 'And how is GraphQL different from it?'],
        expect: 'REST API GraphQL different',
        answerAny: ['graphql', 'query', 'endpoint'],
        answers: 2,
    },
    {
        id: 'long-monologue',
        lean: true,
        voice: 'en-IN-PrabhatNeural',
        parts: [
            'So in my current role we run about forty services on Kubernetes, most of them written in Go, and we have been seeing latency spikes every evening when traffic peaks, mostly on the checkout path, and the on-call team has been adding replicas by hand which is not sustainable.',
            'Given all of that, how would you approach autoscaling for this system?',
        ],
        expect: 'Kubernetes latency scaling',
        answerAny: ['hpa', 'autoscal', 'metric', 'cpu', 'replica'],
        answers: 1,
    },
    {
        id: 'silence-only',
        voice: 'en-US-JennyNeural',
        parts: [{ pause: 6000 }],
        expect: '',
        answers: 0,
    },
    {
        id: 'noise-only',
        voice: 'en-US-JennyNeural',
        parts: [{ pause: 6000 }],
        noise: { type: 'brown', snrDb: -20 },
        expect: '',
        answers: 0,
    },
];

// Non-English sessions: the language the user picks in Settings is sent with each piece of speech.
const languages = [
// script: the writing system the transcript must come back in.
    { code: 'hi-IN', voice: 'hi-IN-MadhurNeural', text: 'आपने पिछली कंपनी क्यों छोड़ी?', expect: 'आपने पिछली', script: /[\u0900-\u097F]/, lean: true },
    { code: 'ta-IN', voice: 'ta-IN-PallaviNeural', text: 'உங்களைப் பற்றி சொல்லுங்கள்.', expect: '', script: /[\u0B80-\u0BFF]/, lean: true, known: "Cloudflare's speech fallback (Nova-3 and Whisper) writes Tamil in Hindi script; only Groq returns Tamil script" },
    { code: 'es-ES', voice: 'es-ES-AlvaroNeural', text: '¿Por qué quieres trabajar con nosotros?', expect: 'trabajar nosotros', script: /[a-z]/i },
    { code: 'de-DE', voice: 'de-DE-ConradNeural', text: 'Was sind Ihre größten Stärken?', expect: 'Stärken', script: /[a-z]/i },
    { code: 'ja-JP', voice: 'ja-JP-KeitaNeural', text: 'あなたの長所は何ですか？', expect: '', script: /[\u3040-\u30FF\u4E00-\u9FFF]/ },
    { code: 'ar-XA', voice: 'ar-SA-HamedNeural', text: 'لماذا تريد هذه الوظيفة؟', expect: '', script: /[\u0600-\u06FF]/ },
    { code: 'cmn-CN', voice: 'zh-CN-YunxiNeural', text: '你为什么想要这份工作？', expect: '', script: /[\u4E00-\u9FFF]/, lean: true },
];

module.exports = { questions, languages };
