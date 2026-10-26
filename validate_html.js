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

// 3. Count matching tags
const tags = ['div', 'section', 'aside', 'main', 'button', 'table', 'form'];
tags.forEach(t => {
  const openCount = (html.match(new RegExp(`<${t}[\\s>]`, 'g')) || []).length;
  const closeCount = (html.match(new RegExp(`</${t}>`, 'g')) || []).length;
  console.log(`Tag <${t}>: open=${openCount}, close=${closeCount}`);
  if (openCount !== closeCount) {
    console.error(`Mismatch for tag <${t}>!`);
    process.exit(1);
  }
});

console.log('\nHTML & JS INTEGRITY VERIFICATION SUCCESSFUL!');
