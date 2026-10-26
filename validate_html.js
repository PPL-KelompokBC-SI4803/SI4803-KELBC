const fs = require('fs');

const html = fs.readFileSync('index.html', 'utf8');

// 1. Check JS syntax
const scriptMatches = html.match(/<script>([\s\S]*?)<\/script>/g);
console.log('Found inline scripts:', scriptMatches ? scriptMatches.length : 0);

if (scriptMatches) {
  scriptMatches.forEach((s, idx) => {
    const code = s.replace('<script>', '').replace('</script>', '');
    try {
      new Function(code);
      console.log(`Script ${idx + 1} syntax valid!`);
    } catch (err) {
      console.error(`Script ${idx + 1} syntax error:`, err.message);
      process.exit(1);
    }
  });
}

// 2. Check DOM IDs used in getElementById
const idMatches = [...html.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)];
const usedIds = [...new Set(idMatches.map(m => m[1]))];
console.log(`Checking ${usedIds.length} unique getElementById IDs...`);

let missingIds = [];
usedIds.forEach(id => {
  const pattern = new RegExp(`id=["']${id}["']`);
  if (!pattern.test(html)) {
    missingIds.push(id);
  }
});

if (missingIds.length > 0) {
  console.error('Missing DOM element IDs:', missingIds);
  process.exit(1);
} else {
  console.log('All 50+ getElementById IDs are present in the DOM!');
}

// 3. Structural Singleton Tags & Hierarchy Check
const singletonTags = ['html', 'head', 'body', 'style'];
singletonTags.forEach(t => {
  const openCount = (html.match(new RegExp(`<${t}[\\s>]`, 'g')) || []).length;
  const closeCount = (html.match(new RegExp(`</${t}>`, 'g')) || []).length;
  console.log(`Singleton Tag <${t}>: open=${openCount}, close=${closeCount}`);
  if (openCount !== 1 || closeCount !== 1) {
    console.error(`Mismatch or duplicate for singleton tag <${t}>: open=${openCount}, close=${closeCount}! Expected exactly 1 each.`);
    process.exit(1);
  }
});

// Hierarchy check:
const headOpenIdx = html.search(/<head[\s>]/);
const headCloseIdx = html.indexOf('</head>');
const styleOpenIdx = html.search(/<style[\s>]/);
const styleCloseIdx = html.indexOf('</style>');
const bodyOpenIdx = html.search(/<body[\s>]/);
const bodyCloseIdx = html.indexOf('</body>');

if (headOpenIdx === -1 || headCloseIdx === -1 || styleOpenIdx === -1 || styleCloseIdx === -1 || bodyOpenIdx === -1 || bodyCloseIdx === -1) {
  console.error('Missing critical structural tags!');
  process.exit(1);
}

if (!(headOpenIdx < styleOpenIdx && styleCloseIdx < headCloseIdx)) {
  console.error('Tag hierarchy error: <style> must be fully enclosed within <head> and </head>!');
  process.exit(1);
}

if (!(headCloseIdx < bodyOpenIdx && bodyOpenIdx < bodyCloseIdx)) {
  console.error('Tag hierarchy error: <body> must appear after </head> and before </body>!');
  process.exit(1);
}

// 4. Check for CSS leakage inside <body>
const bodyContent = html.slice(bodyOpenIdx + 6, bodyCloseIdx);
const bodyContentWithoutScripts = bodyContent.replace(/<script[\s\S]*?<\/script>/gi, '');
const bodyTextOnly = bodyContentWithoutScripts.replace(/<[^>]+>/g, ' ');

const forbiddenCssPatterns = [
  { name: 'PO Document CSS selector', pattern: /\.po-document\s*\{/ },
  { name: 'Auth Screen CSS selector', pattern: /\.auth-screen\s*\{/ },
  { name: 'App Layout CSS selector', pattern: /\.app-layout\s*\{/ },
  { name: 'PBI CSS comment header', pattern: /\/\*\s*PBI\s*17/i },
  { name: 'Sprint 1 CSS comment header', pattern: /\/\*\s*AUTH SCREEN & LOGIN PORTAL/i },
  { name: 'Raw CSS property block', pattern: /\{[^{}]*(?:display\s*:\s*flex|position\s*:\s*fixed|background\s*:\s*linear-gradient)[^{}]*\}/ }
];

for (const check of forbiddenCssPatterns) {
  if (check.pattern.test(bodyTextOnly)) {
    console.error(`FATAL: Leaked CSS detected in body text (${check.name})!`);
    process.exit(1);
  }
}
console.log('CSS encapsulation verified: Zero CSS rules or comment headers leaked into <body>!');

// 5. Container & Content Tags Balance Check
const contentTags = ['div', 'section', 'aside', 'main', 'button', 'table', 'form'];
contentTags.forEach(t => {
  const openCount = (html.match(new RegExp(`<${t}[\\s>]`, 'g')) || []).length;
  const closeCount = (html.match(new RegExp(`</${t}>`, 'g')) || []).length;
  console.log(`Tag <${t}>: open=${openCount}, close=${closeCount}`);
  if (openCount !== closeCount) {
    console.error(`Mismatch for tag <${t}>! open=${openCount}, close=${closeCount}`);
    process.exit(1);
  }
});

console.log('\nHTML & JS INTEGRITY VERIFICATION SUCCESSFUL!');
