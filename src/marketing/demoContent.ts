// Example sessions shown in the product previews. They are written examples, labelled as such on the page.
export type SceneId = 'listen' | 'screen' | 'type';

export const scenes: { id: SceneId; tab: string; status: string; headline: string; question: string; points: string[] }[] = [
    {
        id: 'listen',
        tab: 'Listen',
        status: 'Listening to the audio you selected',
        headline: 'lectures & calls.',
        question: 'Why isn’t a hash table always O(1)?',
        points: ['Two keys can land in the same bucket.', 'Many collisions turn a lookup into a list scan.', 'A good hash and resizing keep it near O(1).'],
    },
    {
        id: 'screen',
        tab: 'Screenshot',
        status: 'Reading the screenshot you took',
        headline: 'code on screen.',
        question: 'Why does this loop crash?',
        points: ['The + 1 makes the loop run one step too far.', 'The last valid index is len(marks) - 1.', 'Write “for mark in marks” instead.'],
    },
    {
        id: 'type',
        tab: 'Type',
        status: 'Answering the question you typed',
        headline: 'interview prep.',
        question: 'How do I explain my final-year project?',
        points: ['Start with the problem it solves.', 'Say which part you built yourself.', 'Finish with a result you can show.'],
    },
];

export const transcriptLine = '…lookups are constant time on average, but not in the worst case.';

export interface ProfileExample {
    name: string;
    gives: string;
    question: string;
    points: string[];
}

export const profileExamples: ProfileExample[] = [
    {
        name: 'Exam Prep',
        gives: 'A study tutor. It explains the method while you revise.',
        question: 'Solve 2x² − 8 = 0',
        points: ['Add 8 to both sides: 2x² = 8.', 'Divide by 2: x² = 4.', 'Take both roots: x = 2 or x = −2.'],
    },
    {
        name: 'Technical Interview',
        gives: 'Words you can say out loud for a technical question.',
        question: 'How should we handle API timeouts?',
        points: ['Set a deadline for each request.', 'Retry safe operations with backoff.', 'Show the user how to retry.'],
    },
    {
        name: 'Job Interview',
        gives: 'Answers in your own words, using the resume you add.',
        question: 'Tell me about a team problem.',
        points: ['Name the project and your role.', 'Say what went wrong and what you did.', 'End with what changed.'],
    },
    {
        name: 'Presentation',
        gives: 'Clear lines for a presenter.',
        question: 'Why did you choose this sample size?',
        points: ['We asked everyone who took the course.', 'That gave us 84 complete answers.', 'A second college would make it stronger.'],
    },
    {
        name: 'Business Meeting',
        gives: 'A short reply, or help comparing options.',
        question: 'Can we ship both features this month?',
        points: ['We can finish sign-in this month.', 'Reports need two more weeks of testing.', 'I suggest we ship sign-in first.'],
    },
    {
        name: 'Sales Call',
        gives: 'A draft reply to a customer question.',
        question: 'How is this different from our current tool?',
        points: ['Ask which step takes them the longest.', 'Show that one step in the product.', 'Agree on a small trial.'],
    },
    {
        name: 'Negotiation',
        gives: 'A way to compare alternatives before you respond.',
        question: 'Can you lower the price?',
        points: ['Ask what budget they planned for.', 'Offer a smaller scope at that budget.', 'Keep the full scope at the full price.'],
    },
];

export interface DemoCase {
    id: string;
    title: string;
    give: string;
    evidence: string;
    question: string;
    points: string[];
    kind: 'audio' | 'code' | 'chart' | 'text';
}

export const studentCases: DemoCase[] = [
    {
        id: 'lectures',
        title: 'Follow an online lecture',
        give: 'Speaker audio from the class',
        evidence: '…so appending to the array is amortised constant time.',
        question: 'What does “amortised” mean here?',
        points: ['Most appends are cheap.', 'Now and then the array has to resize.', 'Spread over many appends, the cost stays constant.'],
        kind: 'audio',
    },
    {
        id: 'code',
        title: 'Understand a code error',
        give: 'A screenshot of the error',
        evidence: 'TypeError: Cannot read properties of undefined (reading ‘map’)',
        question: 'Why is “students” undefined?',
        points: ['The page draws before the data arrives.', 'Start with an empty list.', 'Show a loading message until it loads.'],
        kind: 'code',
    },
    {
        id: 'interviews',
        title: 'Practise for interviews',
        give: 'Your resume and a typed question',
        evidence: 'Ask me about the library app on my resume.',
        question: 'What was hardest about the library app?',
        points: ['Two people could borrow the last copy.', 'I moved the check into one database step.', 'Then I tested it with two users at once.'],
        kind: 'text',
    },
    {
        id: 'revision',
        title: 'Revise a topic',
        give: 'A practice question, with Exam Prep on',
        evidence: 'Why does ice float on water?',
        question: 'Why does ice float on water?',
        points: ['Water expands when it freezes.', 'The same mass takes up more space.', 'Ice is less dense, so it floats.'],
        kind: 'text',
    },
];

export const meetingCases: DemoCase[] = [
    {
        id: 'discount',
        title: 'They ask for a discount',
        give: 'Speaker audio from the call',
        evidence: '“We love the design. Can you do it for 20% less?”',
        question: 'Can you do it for 20% less?',
        points: ['I’m glad you like the design.', 'The price covers all five pages.', 'For 20% less, I could do four pages. Would that work?'],
        kind: 'audio',
    },
    {
        id: 'chart',
        title: 'They point at a chart',
        give: 'Your screen, with Ctrl + Enter',
        evidence: 'Sales by month: Jan 42, Feb 45, Mar 31, Apr 47',
        question: 'What happened in March?',
        points: ['March fell to 31, from 45 in February.', 'April came back to 47.', 'The chart doesn’t show why. I’ll check and send you the reason.'],
        kind: 'chart',
    },
    {
        id: 'date',
        title: 'They want a date',
        give: 'Speaker audio, plus the dates you added',
        evidence: '“When will it be ready?”',
        question: 'When will it be ready?',
        points: ['You’ll have a first draft in two weeks.', 'Then we need one week for your changes.', 'So plan for three weeks from the day we start.'],
        kind: 'audio',
    },
    {
        id: 'compare',
        title: 'They already use something',
        give: 'Speaker audio from the call',
        evidence: '“How is this different from what we use now?”',
        question: 'How is this different from what we use now?',
        points: ['It depends on what slows you down today.', 'Which step takes your team the longest?', 'I can show you that one step now.'],
        kind: 'audio',
    },
];

export const historySessions = [
    { name: 'Technical Interview', when: 'Today', question: 'How should we handle API timeouts?', lines: profileExamples[1].points },
    { name: 'Exam Prep', when: 'Yesterday', question: 'Solve 2x² − 8 = 0', lines: profileExamples[0].points },
    { name: 'Presentation', when: 'Earlier this week', question: 'Why did you choose this sample size?', lines: profileExamples[3].points },
];

export const audioModes = [
    { name: 'Speaker Only (Interviewer)', hears: 'Hintio hears the other side: the lecturer, interviewer or caller.', speaker: true, mic: false },
    { name: 'Microphone Only (Me)', hears: 'Hintio hears only you.', speaker: false, mic: true },
    { name: 'Both Speaker and Microphone', hears: 'Hintio hears you and the other side.', speaker: true, mic: true },
    { name: 'No Audio (Screenshots Only)', hears: 'Hintio hears nothing. Use screenshots and typed questions.', speaker: false, mic: false },
];

// The same four settings, described for a client call.
export const meetingAudioModes: typeof audioModes = [
    { name: 'Speaker Only', hears: 'Hintio hears the other side of the call. This is the usual choice.', speaker: true, mic: false },
    { name: 'Microphone Only', hears: 'Hintio hears only you.', speaker: false, mic: true },
    { name: 'Both', hears: 'Hintio hears the whole conversation, you included.', speaker: true, mic: true },
    { name: 'No Audio', hears: 'Hintio hears nothing. Use screenshots and typed questions.', speaker: false, mic: false },
];
