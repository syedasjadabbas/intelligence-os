# Intelligence OS

**A private, multi-tenant RAG platform: upload documents, ask questions, and get grounded answers with page-level citations.**

[![RAG Evaluation CI Gate](https://github.com/syedasjadabbas/intelligence-os/actions/workflows/rag-evaluation.yml/badge.svg)](https://github.com/syedasjadabbas/intelligence-os/actions/workflows/rag-evaluation.yml)
![Python](https://img.shields.io/badge/python-3.11-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-async-009688?logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-4169E1?logo=postgresql&logoColor=white)

Intelligence OS ingests PDFs into a tenant-isolated knowledge base and answers questions over them with a hybrid retrieval pipeline: dense vectors and full-text search fused with Reciprocal Rank Fusion, then cross-encoder reranking and grounded generation. It runs fully locally by default (local embeddings, local reranker, Ollama), and it ships with a built-in evaluation framework that gates every push on retrieval and answer quality.

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start (Docker)](#quick-start-docker)
- [Local development](#local-development)
- [Configuration](#configuration)
- [API overview](#api-overview)
- [RAG evaluation and CI quality gate](#rag-evaluation-and-ci-quality-gate)
- [Testing](#testing)
- [Observability](#observability)
- [Project structure](#project-structure)
- [Security notes](#security-notes)

---

## Features

**Retrieval and answering**
- Hybrid search: pgvector HNSW cosine search plus PostgreSQL full-text search (`ts_rank_cd`), fused with weighted Reciprocal Rank Fusion
- Cross-encoder reranking (local `ms-marco-MiniLM-L-6-v2`, Cohere, or a deterministic offline scorer)
- Conversational query rewriting, so follow-up questions resolve against chat history
- Grounded answers with citations (document, page, section) and a refusal guardrail when the evidence is insufficient
- Streaming chat responses over Server-Sent Events
- Pipeline trace for every answer: rewritten query, retrieved candidates, rerank scores

**Multi-tenancy and access control**
- Every tenant-owned table is scoped by `org_id`, enforced in the application layer and by PostgreSQL row-level security
- Users can belong to several organizations and switch between them
- Role-based access: `ADMIN`, `MEMBER`, `VIEWER`
- JWT authentication; the tenant ID comes from the signed token, never from the request body

**Ingestion**
- Single and batch PDF upload with background processing and status tracking
- Heading-aware chunking, so each chunk carries its own section heading for precise citations
- Document versioning, content-hash deduplication and failed-job retry

**Scalability and operations**
- ARQ background workers on Redis, with an inline fallback for development
- Redis caching of embeddings and retrieval results, scoped per tenant
- Pluggable LLM providers: Ollama, vLLM / any OpenAI-compatible server, OpenAI, Gemini
- Liveness and readiness probes, Prometheus metrics, structured JSON logging, optional OpenTelemetry tracing
- Production Docker Compose stack with a migration job, API, worker, frontend and an optional monitoring profile

**Evaluation**
- 50-case golden benchmark covering single-hop, multi-hop, coreference, multi-document, semantic, citation, reranking and unanswerable questions
- Retrieval metrics (Recall@k, MRR, nDCG@5), citation metrics, answer-quality judges and refusal rates
- Dataset management, async evaluation runs, cancellation and recovery, and run comparison in the UI
- CI regression gate that fails the build when quality drops below threshold

---

## Architecture

```
                         ┌──────────────────────────┐
                         │  Next.js 16 frontend     │
                         │  workspace · documents · │
                         │  evaluations             │
                         └────────────┬─────────────┘
                                      │ REST + SSE
                         ┌────────────▼─────────────┐
                         │  FastAPI API (/api/v1)   │
                         │  auth · RBAC · tenant    │
                         │  context (JWT → org_id)  │
                         └──┬──────────┬─────────┬──┘
              enqueue jobs  │          │ cache   │ SQL (RLS: app.current_org_id)
                  ┌─────────▼──┐   ┌───▼─────┐ ┌─▼────────────────────────┐
                  │ ARQ worker │   │ Redis 7 │ │ PostgreSQL 16 + pgvector │
                  │ parse ·    │◄──┤ queue · │ │ HNSW + GIN indexes       │
                  │ chunk ·    │   │ cache   │ └──────────────────────────┘
                  │ embed      │   └─────────┘
                  └────────────┘
```

**Question-answering flow**

```
question ─► query rewrite (uses chat history) ─► hybrid retrieval
        ─► vector search (HNSW) ┐
        ─► full-text search     ┴─► RRF fusion ─► cross-encoder rerank
        ─► sufficiency guardrail ─► LLM generation ─► answer + citations + trace
```

Fusion score for a chunk `d`:

```
score(d) = w_vec / (RRF_K + rank_vec(d)) + (1 - w_vec) / (RRF_K + rank_kw(d))
```

with `RRF_K = 60` and `w_vec = 0.5` by default.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| API | FastAPI, Pydantic v2, SQLAlchemy 2.0 (async), Alembic |
| Database | PostgreSQL 16 with pgvector (HNSW), full-text search (GIN), row-level security |
| Queue and cache | Redis 7, ARQ |
| Embeddings | `sentence-transformers/all-MiniLM-L6-v2` (384-dim, local), or OpenAI |
| Reranking | `cross-encoder/ms-marco-MiniLM-L-6-v2` (local), or Cohere |
| Generation | Ollama (default `llama3.2:1b`), vLLM / OpenAI-compatible, OpenAI, Gemini |
| Observability | Prometheus, Grafana, OpenTelemetry, structured logging |
| CI | GitHub Actions deterministic RAG evaluation gate |

---

## Quick start (Docker)

Requirements: Docker with Compose, and [Ollama](https://ollama.com) on the host for local generation.

```bash
# 1. Pull the default local model
ollama pull llama3.2:1b

# 2. Create your environment file and set real secrets
cp .env.production.example .env
#    edit .env: POSTGRES_PASSWORD, JWT_SECRET_KEY (openssl rand -hex 32), CORS_ORIGINS

# 3. Build and start the stack (runs migrations automatically)
docker compose up -d --build

# Optional: also start Prometheus and Grafana
docker compose --profile monitoring up -d
```

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| API | http://localhost:8000 |
| API docs (Swagger) | http://localhost:8000/docs |
| Prometheus (monitoring profile) | http://localhost:9090 |
| Grafana (monitoring profile) | http://localhost:3001 |

Open http://localhost:3000/register to create an organization and its first admin account.

---

## Local development

Requirements: Python 3.11, Node.js 20+, and optionally Docker for PostgreSQL and Redis.

### 1. Infrastructure

```bash
docker compose up -d postgres redis
```

If PostgreSQL is unreachable, the backend falls back to a local SQLite database (`backend/intelligence_os_dev.db`) so you can develop offline. With `TASK_QUEUE_MODE=auto`, ingestion runs inline when Redis is not available.

### 2. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .\.venv\Scripts\activate
pip install -r requirements.txt

cp ../.env.example .env            # adjust as needed
alembic upgrade head               # or: python run_migrations.py
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Run a background worker in a second terminal (needs Redis):

```bash
arq app.workers.arq_worker.WorkerSettings
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

On Windows, `run_dev.ps1` (or `run_dev.bat`) starts the backend and frontend together.

---

## Configuration

All settings are read from environment variables. See [`.env.example`](.env.example) for development and [`.env.production.example`](.env.production.example) for production. The most important ones:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgresql+asyncpg://…/intelligence_os` | Async database connection |
| `ENABLE_POSTGRES_RLS` | `true` | Enforce row-level tenant isolation in PostgreSQL |
| `REDIS_URL` | `redis://localhost:6379/0` | Queue and cache |
| `TASK_QUEUE_MODE` | `auto` | `arq`, `inline`, or `auto` (ARQ when Redis is up) |
| `CACHE_ENABLED` | `true` | Redis caching of embeddings and retrieval results |
| `JWT_SECRET_KEY` | dev placeholder | **Must be replaced in production** |
| `EMBEDDING_PROVIDER` | `local` | `local`, `openai`, or `mock` |
| `EMBEDDING_DIM` | `384` | Must match the embedding model and the pgvector column |
| `LLM_PROVIDER` | `ollama` | `ollama`, `vllm`, `openai`, `gemini` |
| `LLM_MODEL` | `llama3.2:1b` | Model name for the selected provider |
| `RERANKER_PROVIDER` | `auto` | `auto`, `cohere`, `local`, `deterministic` |
| `RRF_K` / `HNSW_EF_SEARCH` | `60` / `64` | Fusion constant and HNSW search breadth |
| `LOG_FORMAT` | `text` | `json` for production log pipelines |
| `OTEL_ENABLED` | `false` | Export OpenTelemetry traces |

---

## API overview

Versioned endpoints live under `/api/v1`. Full interactive documentation is at `/docs`.

| Area | Prefix | Highlights |
|---|---|---|
| Auth | `/auth` | `register-org`, `login`, `token` (OAuth2), `me`, `organizations`, `switch-org` |
| Organizations | `/org` | Organization details, user and member management (admin) |
| Documents | `/documents` | `upload`, `upload/batch`, list, detail, `status`, `retry`, delete |
| Search | `/search` | Hybrid retrieval with metadata filters |
| Chat | `/chat` | Conversations, messages, `messages/stream` (SSE) |
| Evaluations | `/evaluations` | Runs, results, `compare`, cancel and recover, datasets and test cases |
| Health | `/health`, `/health/live`, `/health/ready`, `/metrics` | Probes and Prometheus metrics (also served at the root) |

---

## RAG evaluation and CI quality gate

The evaluation framework (`backend/app/eval`) runs the 50-case golden dataset through the full retrieval pipeline and scores retrieval, citations, answer quality and refusals.

```bash
cd backend

# Deterministic offline run, exactly as CI runs it (no network or API keys)
python -m app.eval.cli --judge deterministic --offline --check-regression \
  --db-url sqlite+aiosqlite:///ci_eval.db --output-json eval-results.json
```

The [RAG Evaluation CI Gate](.github/workflows/rag-evaluation.yml) runs this on every push and pull request and fails the build if any metric falls below its threshold. Current results on `main`:

| Metric | Result | Threshold |
|---|---|---|
| Pass rate | 96.0% (48/50) | ≥ 90% |
| Recall@3 | 0.911 | ≥ 0.85 |
| Recall@5 | 0.967 | ≥ 0.90 |
| MRR | 0.846 | ≥ 0.80 |
| nDCG@5 | 0.866 | ≥ 0.85 |
| Citation precision | 1.000 | ≥ 0.85 |
| Citation coverage | 1.000 | ≥ 0.90 |
| Correct refusal rate | 1.000 | = 1.00 |
| False refusal rate | 0.000 | ≤ 0.05 |

Offline runs use deterministic feature-hashed embeddings and a deterministic judge so results are reproducible. Use `--judge llm` and drop `--offline` to evaluate against real models. Evaluation runs and datasets can also be managed from the **Evaluations** page in the web app.

---

## Testing

```bash
cd backend
pytest                              # platform test suite (tests/)
python test_auth_flow.py            # auth, RBAC and tenant isolation
python test_ingestion_flow.py       # parsing, chunking and ingestion
python test_hybrid_search.py        # vector, full-text and RRF retrieval
python test_rag_pipeline.py         # rewriting, reranking, grounded answers
python test_eval_runner.py          # evaluation runner

cd ../frontend
npm test
```

Further regression scripts live in `backend/test_*.py` (chunker, PDF headings, evaluation API, datasets, cancellation and recovery, log redaction).

---

## Observability

- **Health:** `/health/live` (process up) and `/health/ready` (database and Redis reachable), used by the Compose health checks
- **Metrics:** Prometheus metrics at `/metrics`, including retrieval and embedding latency with cache-hit labels
- **Dashboards:** `docker compose --profile monitoring up -d` starts Prometheus and Grafana with the datasource pre-provisioned
- **Logging:** structured logs (`LOG_FORMAT=json`) with credential redaction
- **Tracing:** OpenTelemetry spans around retrieval and generation when `OTEL_ENABLED=true`

---

## Project structure

```
intelligence-os/
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/   # auth, org, documents, search, chat, evaluations, health
│   │   ├── core/               # config, database (RLS context), security, cache, logging, metrics, telemetry
│   │   ├── eval/               # evaluation runner, metrics, judges, regression gate, golden dataset
│   │   ├── llm/                # provider abstraction: Ollama, OpenAI-compatible, Gemini
│   │   ├── models/             # SQLAlchemy models
│   │   ├── rag/                # sufficiency and refusal guardrails
│   │   ├── repositories/       # data-access layer
│   │   ├── schemas/            # Pydantic request and response models
│   │   ├── services/           # ingestion, chunking, embeddings, retrieval, reranking, RAG, chat
│   │   ├── workers/            # ARQ worker, queue and tasks
│   │   └── main.py
│   ├── alembic/versions/       # 0001 schema … 0008 enterprise upgrade (memberships, versioning, RLS)
│   ├── tests/                  # pytest suite
│   └── Dockerfile
├── frontend/
│   ├── app/                    # workspace, documents, evaluations, login, register
│   ├── components/             # app shell, chat, citation drawer, pipeline trace, UI kit
│   └── Dockerfile
├── monitoring/                 # Prometheus config and Grafana provisioning
├── .github/workflows/          # RAG evaluation CI gate
├── docker-compose.yml
├── .env.example
└── .env.production.example
```

---

## Security notes

- Replace `JWT_SECRET_KEY`, database passwords and the Grafana admin password before any deployment.
- Keep `ENABLE_POSTGRES_RLS=true` in production; it is the database-level backstop for tenant isolation.
- Never commit `.env` files or real credentials; only the `*.example` templates belong in version control.
- Uploaded files are stored per tenant under `UPLOAD_DIR/{org_id}/`.
