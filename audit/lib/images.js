// Test screenshots: a coding question rendered to PNG, like a shared screen in an interview.
const sharp = require('sharp');

const QUESTION_LINES = [
    'Problem 3: Two Sum',
    '',
    'Given an array of integers nums and an integer target,',
    'return the indices of the two numbers that add up to target.',
    '',
    'Example: nums = [2, 7, 11, 15], target = 9  ->  [0, 1]',
    '',
    'def two_sum(nums, target):',
    '    # your code here',
];

function questionHtml() {
    const lines = QUESTION_LINES.map(l => `<div>${l.replace(/</g, '&lt;') || '&nbsp;'}</div>`).join('');
    return `<!doctype html><html><body style="margin:0;background:#1e1e1e;color:#d4d4d4;font:28px Consolas,monospace;padding:80px">${lines}</body></html>`;
}

async function codingQuestionPng({ width = 1600, height = 900 } = {}) {
    const text = QUESTION_LINES.map(
        (l, i) => `<text x="80" y="${120 + i * 56}" font-family="Consolas, monospace" font-size="34" fill="#d4d4d4">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>`
    ).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#1e1e1e"/>${text}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { codingQuestionPng, questionHtml };
