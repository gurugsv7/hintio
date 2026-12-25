import { productionRelease } from '../lib/productionRelease';

export type Question = [question: string, answer: string];

const trial = productionRelease.freeTrialsEnabled ? 'The free trial has three sessions of up to 10 minutes each and expires after 30 days. ' : '';

export const homeQuestions: Question[] = [
    [
        'What does Hintio do?',
        'Hintio is a Windows desktop AI assistant. It transcribes the audio you select, reads the screenshots you capture and answers typed questions in a movable window. Use it to follow a lecture, understand code, practise answers or discuss a document.',
    ],
    [
        'Can I use Hintio in class or in an exam?',
        'Use it to study, revise and practise. Many colleges and employers restrict AI tools or recording, so check the rules first, and do not use it in a graded exam or interview where AI help is not allowed. Get permission before you transcribe other people.',
    ],
    [
        'Which desktop platform can I download?',
        'The current download is for Windows. There is no Mac installer available here. The unsigned Windows release can be blocked by Smart App Control, so check that it opens on your PC before you buy access.',
    ],
    [
        'When does my access expire?',
        `${trial}Monthly access renews until cancelled. Yearly access is prepaid for 365 days. Paid plans have no fixed number of sessions; your key must be active and unexpired.`,
    ],
    [
        'Can I customise the shortcuts?',
        'Yes. Open Settings → Keyboard Shortcuts in the desktop app. Your saved shortcuts override the defaults shown in our guide.',
    ],
];

export const meetingQuestions: Question[] = [
    [
        'Do I have to tell people I’m using it?',
        'Ask everyone on the call before you start. In many places you need their permission to transcribe them, and your client or employer may have rules about AI tools. If someone says no, choose No Audio or leave Hintio closed.',
    ],
    [
        'Does it work with Zoom, Google Meet and Teams?',
        'Hintio does not plug into a meeting app. In Speaker Only it listens to the sound playing on your Windows PC, so it can hear a call in your browser or in a desktop app. Try it on a practice call first.',
    ],
    [
        'Where does the audio go?',
        'The audio you select goes through Hintio’s server to online AI services, which turn it into text and write the reply. Screenshots go to online AI services too. Do not use it for anything you are not allowed to share.',
    ],
    [
        'Can I trust the reply?',
        'Read it before you say it. AI can be wrong about prices, dates and numbers. Replies fit better when you add your own facts before the call, but you still decide what to promise.',
    ],
    [
        'Does it work on a phone or a Mac?',
        'No. Hintio runs on 64-bit Windows only. The installer is unsigned, so Windows may warn you or block it. Check that it opens on your PC before you buy access.',
    ],
    [
        'What does it cost?',
        `${trial}You do not need a payment card for the trial. Monthly and yearly prices are on the pricing page.`,
    ],
];

export const setupQuestions: Question[] = [
    [
        'Key rejected?',
        'Copy the full key without extra spaces. It must be active and unexpired; trial keys also need sessions remaining. For a paid key, use the recovery link with the Google account you paid with.',
    ],
    [
        'No transcription?',
        'Check the audio mode in Settings and the capture permissions requested by the desktop app. Speaker Only is the recommended starting point.',
    ],
    [
        'Shortcut conflict?',
        'Change the binding in Settings → Keyboard Shortcuts, then try again. The shortcut guide shows the default combinations.',
    ],
];

export const studentQuestions: Question[] = [
    [
        'Can Hintio transcribe my online lecture?',
        'Yes. Choose Speaker Only and Hintio transcribes the sound playing on your PC, such as a class in your browser or a meeting app. Ask your lecturer before you transcribe a live class.',
    ],
    [
        'Can it explain an error in my code?',
        'Yes. Take a screenshot of the code and the error and ask about it. If the problem spans several windows, add up to three screenshots to one question. Test the suggested fix yourself, because AI answers can be wrong.',
    ],
    [
        'Is Hintio free for students?',
        productionRelease.freeTrialsEnabled
            ? 'There is a free trial with three sessions of up to 10 minutes each, and it does not need a payment card. There is no separate student price at the moment.'
            : 'There is no separate student price at the moment. Compare the monthly and yearly plans on the pricing page.',
    ],
    [
        'Can I use it during an exam?',
        'Only if your exam rules clearly allow AI tools. The Exam Prep profile is a tutor for revision: it explains the method so you can do the next question on your own.',
    ],
];
