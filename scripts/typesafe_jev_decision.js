/**
 * TypeSafe AI - Jev Decision Engine Client for VaxChain ID
 * Model: jev-latest (System One non-autoregressive decision model)
 * Endpoint: https://api.typesafe.ai/v1/systemone
 */

const fs = require('node:fs');
const path = require('node:path');

// Read API key from env or arguments or .env
function getApiKey() {
  if (process.env.TYPESAFE_API_KEY) {
    return process.env.TYPESAFE_API_KEY.trim();
  }
  const arg = process.argv.find((a) => a.startsWith('--key='));
  if (arg) {
    return arg.split('=')[1].trim();
  }
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    const match = content.match(/TYPESAFE_API_KEY=([^\r\n]+)/);
    if (match) return match[1].trim();
  }
  return null;
}

const PROJECT_STATE = `
Project Name: VaxChain ID
Type: Coursework Software Engineering (PPL Semester 5, SI4803)
Team Size: 7 undergraduate software engineering students (roles: PM, Backend, Frontend, QA/IoT)
Domain: Cold-chain vaccine logistics and inventory management (+2.0°C to +8.0°C safe range).
Key Features:
1. Multi-role RBAC: Admin Dinkes, Petugas Puskesmas, Produsen (Bio Farma), Kurir/Logistik.
2. FEFO Inventory: First-Expired, First-Out automatic stock allocation with batch expiration tracking.
3. Cold-Chain IoT Telemetry: Real-time temperature & GPS monitoring, breach alerting (<2°C or >8°C triggers quarantine).
4. Handover & BAST: Digital delivery handover verification between logistics and health facilities.
Current Codebase Status:
- 1 monolithic working prototype (index.html, ~6500 lines) with rich UI, client-side JWT mock, and local storage state.
- Relational SQL schema already defined in .agents/rbac_schema.sql (users, roles, permissions, regions).
- Node.js dev-server already used for local development and live reload.
Team Constraints & Goals:
- Delivery deadline in Sprint cycles (academic semester).
- Need a robust, maintainable architecture with real relational SQL database (ACID compliant for inventory/medical transactions).
- Seamless transition from existing ~6500 lines of frontend logic without having to discard existing UI work.
`.trim();

const DECISION_PAYLOAD = {
  model: 'jev-latest',
  state: PROJECT_STATE,
  questions: {
    recommended_tech_stack: {
      type: 'choice',
      instructions: 'Which tech stack architecture is the most optimal fit for VaxChain ID considering team constraints, domain requirements, and existing assets?',
      criteria: {
        node_express_postgres: 'Node.js (Express/NestJS) + PostgreSQL + Modularized Frontend. Reuses existing JS logic, excellent WebSocket/event streaming for IoT telemetry, low context switching for the team.',
        laravel_mysql: 'Laravel 11 (PHP) + MySQL + Blade/Inertia. Classical monolithic MVC, built-in robust Auth/RBAC (Spatie), rapid CRUD scaffolding, highly popular in Indonesian university PPL curriculum.',
        nextjs_typescript_postgres: 'Next.js (App Router/TypeScript) + PostgreSQL + Prisma/Drizzle. Modern unified fullstack, high type safety, but requires complete React rewrite of existing 6500 lines of UI.',
        fastapi_python_postgres: 'Python FastAPI + PostgreSQL + SQLAlchemy. Excellent for data validation/analytics, but separates frontend and backend across different languages.'
      }
    },
    database_choice: {
      type: 'choice',
      instructions: 'Which database system is best suited for VaxChain ID vaccine batch tracking and cold-chain logs?',
      criteria: {
        postgresql: 'PostgreSQL with TimescaleDB or JSONB support for time-series IoT temperature telemetry and strict ACID transactions.',
        mysql_mariadb: 'MySQL / MariaDB standard relational DB, widely supported in academic environments and aligns with .agents/rbac_schema.sql.'
      }
    },
    migration_strategy: {
      type: 'choice',
      instructions: 'What is the most practical strategy for dealing with the current 6500-line index.html prototype?',
      criteria: {
        separate_frontend_api: 'Keep existing UI intact by breaking index.html into modular components/pages and connecting client-side fetch() calls to a REST/JSON backend API.',
        full_rewrite_blade: 'Port the HTML views into Laravel Blade templates and handle state via server-side session/controllers.',
        full_rewrite_spa_react: 'Discard or rewrite the HTML into React/Vue components from scratch.'
      }
    },
    academic_deadline_risk: {
      type: 'score',
      instructions: 'Score the implementation risk regarding academic deadline if the team switches to a heavy rewrite vs incremental API decoupling',
      criteria: [
        'Low risk: Incremental API backend with existing HTML/JS UI preserved',
        'Medium risk: Monolithic Laravel MVC migration with Blade templating',
        'High risk: Full frontend framework rewrite from scratch (e.g., React/Vue)'
      ]
    }
  }
};

async function runDecision() {
  const apiKey = getApiKey();
  console.log('='.repeat(70));
  console.log(' VAXCHAIN ID - DECISION ENGINE (TypeSafe AI / Jev)');
  console.log('='.repeat(70));

  if (!apiKey) {
    console.log('\n[!] Note: TYPESAFE_API_KEY is not set in environment or arguments.');
    console.log('    To call the live TypeSafe Jev API:');
    console.log('    node scripts/typesafe_jev_decision.js --key=YOUR_TYPESAFE_API_KEY');
    console.log('    or set the environment variable: export TYPESAFE_API_KEY="your-key"\n');
    console.log('--- PREPARED JEV PAYLOAD READY FOR SUBMISSION ---');
    console.log(JSON.stringify(DECISION_PAYLOAD, null, 2));
    return;
  }

  console.log('\n[+] Contacting TypeSafe AI System One endpoint (https://api.typesafe.ai/v1/systemone)...');
  console.log('[+] Model: jev-latest');

  try {
    const res = await fetch('https://api.typesafe.ai/v1/systemone', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(DECISION_PAYLOAD)
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error(`\n[!] API Error (${res.status}): ${errText}`);
      return;
    }

    const data = await res.json();
    console.log('\n[✓] Jev Decision Engine Results Received Successfully:\n');
    console.log(JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('\n[!] Network or execution error:', err.message);
  }
}

if (require.main === module) {
  runDecision();
}

module.exports = { runDecision, DECISION_PAYLOAD, PROJECT_STATE };
