# PDF Version Converter Microservice

A microservice for converting PDF versions, built with Hono.js and Ghostscript.

## 🚀 Features

- **PDF Version Conversion**: Convert PDFs between different versions (1.3 - 2.0)
- **Bearer Token Authentication**: Secure API access
- **Sentry Integration**: Comprehensive error tracking and performance monitoring
- **Health Checks**: Multiple endpoints for monitoring (Uptime Kuma compatible)
- **Docker Support**: Production-ready container setup with test environment
- **High Performance**: Based on Hono.js (~4x faster than Express)
- **Graceful Shutdown**: Clean shutdown with proper cleanup
- **Comprehensive Testing**: Full test suite with Docker support (no local Ghostscript required)
- **Code Quality**: ESLint, Prettier, and Husky pre-commit hooks

## 📋 Prerequisites

- Docker & Docker Compose **OR**
- Node.js 20+ and Ghostscript

## 🔧 Installation

### With Docker (recommended)

```bash
# Clone repository
git clone <your-repo-url>
cd pdf-version-converter

# Configure environment variables
cp .env.example .env
# Edit .env and set VALID_TOKENS and SENTRY_DSN

# Create directories
mkdir -p uploads converted

# Start service
docker-compose up -d

# View logs
docker-compose logs -f pdf-converter
```

### Without Docker

```bash
# Install dependencies
pnpm install

# Install Ghostscript
# macOS:
brew install ghostscript

# Ubuntu/Debian:
sudo apt-get install ghostscript

# Alpine Linux:
apk add ghostscript

# Set environment variables
cp .env.example .env
# Edit .env

# Start server
pnpm start
# Or: node app/server.js
```

## ⚙️ Configuration

### Environment Variables (.env)

```env
# Server Port
PORT=3000

# Environment (development/production)
NODE_ENV=production

# Authentication Tokens (comma-separated)
VALID_TOKENS=your-secret-token-1,your-secret-token-2

# Maximum upload size in MB (default: 50)
MAX_FILE_SIZE_MB=50

# Ghostscript timeout per conversion in ms (default: 30000)
GS_TIMEOUT_MS=30000

# Sentry DSN for error tracking
SENTRY_DSN=https://your-sentry-dsn@sentry.io/project-id
```

### Token Generation

```bash
# Generate secure tokens (Linux/macOS):
openssl rand -hex 32

# Or with Node.js:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 📡 API Endpoints

### Public Endpoints (no auth required)

#### `GET /ping`

Simplest health check for monitoring.

**Response:**

```
pong
```

#### `GET /health`

Detailed health check with system information.

**Response:**

```json
{
  "status": "ok",
  "service": "pdf-version-converter",
  "timestamp": "2024-02-01T12:00:00.000Z",
  "uptime": 3600.5,
  "memory": {
    "rss": 52428800,
    "heapTotal": 20971520,
    "heapUsed": 15728640,
    "external": 1048576
  },
  "version": "1.0.0"
}
```

### Protected Endpoints (Bearer Auth required)

#### `POST /convert`

Converts a PDF file to the desired version.

**Headers:**

```
Authorization: Bearer your-secret-token
```

**Body (multipart/form-data):**

- `pdf` (file, required): The PDF file to convert
  - Must be sent with MIME type `application/pdf` (or `application/x-pdf`)
  - The **file content** is validated (`%PDF-` header at offset 0, valid header
    version, `%%EOF` trailer). The file extension is never used as a criterion.
  - Max size: `MAX_FILE_SIZE_MB` (default 50 MB)
- `version` (string, optional): Target PDF version (default: 1.4)
  - Allowed values: `1.3`, `1.4`, `1.5`, `1.6`, `1.7`, `2.0`
  - Strict whitelist — no other value reaches the Ghostscript command line

**Example with cURL:**

```bash
curl -X POST \
  -H "Authorization: Bearer your-secret-token" \
  -F "pdf=@input.pdf" \
  -F "version=1.4" \
  http://localhost:3000/convert \
  --output converted.pdf
```

**Success Response:**

- Status: 200
- Content-Type: application/pdf
- Body: Converted PDF file

**Error Responses:**

```json
// 400 - No file uploaded
{
  "success": false,
  "error": "Keine PDF-Datei hochgeladen"
}

// 400 - Invalid version
{
  "success": false,
  "error": "Ungültige PDF-Version. Erlaubt: 1.3, 1.4, 1.5, 1.6, 1.7, 2.0"
}

// 401 - No token
{
  "success": false,
  "error": "Bearer Token fehlt"
}

// 403 - Invalid token
{
  "success": false,
  "error": "Ungültiger Token"
}

// 413 - File too large
{
  "success": false,
  "error": "Datei zu groß. Maximum: 50 MB"
}

// 415 - Wrong MIME type or content is not a PDF
{
  "success": false,
  "error": "Dateiinhalt ist kein PDF (fehlender %PDF-Header)"
}

// 500 - Conversion failed
{
  "success": false,
  "error": "PDF-Konvertierung fehlgeschlagen",
  "details": "..." // only in development
}
```

#### `GET /status`

Detailed service status with Ghostscript information.

**Headers:**

```
Authorization: Bearer your-secret-token
```

**Response:**

```json
{
  "status": "ok",
  "service": "pdf-version-converter",
  "timestamp": "2024-02-01T12:00:00.000Z",
  "uptime": 3600.5,
  "memory": {...},
  "ghostscript": {
    "available": true,
    "version": "10.02.1"
  },
  "disk": {
    "uploadsDir": true,
    "convertedDir": true
  },
  "environment": "production"
}
```

#### `GET /metrics`

Detailed system metrics for monitoring.

**Headers:**

```
Authorization: Bearer your-secret-token
```

**Response:**

```json
{
  "timestamp": "2024-02-01T12:00:00.000Z",
  "uptime": 3600.5,
  "system": {
    "platform": "linux",
    "arch": "x64",
    "cpus": 4,
    "totalMemory": 16777216000,
    "freeMemory": 8388608000,
    "loadAverage": [0.5, 0.4, 0.3]
  },
  "process": {
    "memory": {...},
    "cpu": {...},
    "pid": 1,
    "nodeVersion": "v20.11.0"
  },
  "directories": {
    "uploads": 0,
    "converted": 0
  }
}
```

## 🔗 Laravel Integration

### Service Provider Setup

**config/services.php:**

```php
return [
    'pdf_converter' => [
        'url' => env('PDF_CONVERTER_URL', 'http://localhost:3000'),
        'token' => env('PDF_CONVERTER_TOKEN'),
    ],
];
```

**.env (Laravel):**

```env
PDF_CONVERTER_URL=http://pdf-converter:3000
PDF_CONVERTER_TOKEN=your-secret-token
```

### Service Class

**app/Services/PdfConverterService.php:**

```php
<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use Illuminate\Http\UploadedFile;

class PdfConverterService
{
    protected string $baseUrl;
    protected string $bearerToken;

    public function __construct()
    {
        $this->baseUrl = config('services.pdf_converter.url');
        $this->bearerToken = config('services.pdf_converter.token');
    }

    public function convertVersion(UploadedFile $pdf, string $targetVersion = '1.4'): string
    {
        $response = Http::withToken($this->bearerToken)
            ->timeout(120)
            ->attach('pdf', file_get_contents($pdf->path()), $pdf->getClientOriginalName())
            ->post("{$this->baseUrl}/convert", [
                'version' => $targetVersion
            ]);

        if ($response->failed()) {
            throw new \Exception('PDF conversion failed');
        }

        return $response->body();
    }

    public function ping(): bool
    {
        try {
            $response = Http::timeout(5)->get("{$this->baseUrl}/ping");
            return $response->successful() && $response->body() === 'pong';
        } catch (\Exception $e) {
            return false;
        }
    }

    public function health(): array
    {
        try {
            $response = Http::timeout(5)->get("{$this->baseUrl}/health");

            if ($response->successful()) {
                return [
                    'status' => 'ok',
                    'data' => $response->json()
                ];
            }

            return [
                'status' => 'error',
                'message' => 'Service not responding correctly'
            ];

        } catch (\Exception $e) {
            return [
                'status' => 'error',
                'message' => $e->getMessage()
            ];
        }
    }
}
```

### Controller Example

```php
<?php

namespace App\Http\Controllers;

use App\Services\PdfConverterService;
use Illuminate\Http\Request;

class PdfController extends Controller
{
    public function __construct(
        protected PdfConverterService $pdfConverter
    ) {}

    public function convert(Request $request)
    {
        $request->validate([
            'pdf' => 'required|file|mimes:pdf|max:51200',
            'version' => 'nullable|in:1.3,1.4,1.5,1.6,1.7,2.0'
        ]);

        $convertedPdf = $this->pdfConverter->convertVersion(
            $request->file('pdf'),
            $request->input('version', '1.4')
        );

        return response($convertedPdf, 200)
            ->header('Content-Type', 'application/pdf')
            ->header('Content-Disposition', 'attachment; filename="converted.pdf"');
    }
}
```

## 📊 Monitoring with Uptime Kuma

### HTTP Monitor Setup

**Option 1: Ping Check (recommended for fast checks)**

- Monitor Type: `HTTP(s)`
- URL: `http://your-server:3000/ping`
- Expected Response: `pong`
- Heartbeat Interval: 60 seconds

**Option 2: Health Check with JSON**

- Monitor Type: `HTTP(s) - Keyword`
- URL: `http://your-server:3000/health`
- Keyword: `"status":"ok"`
- Heartbeat Interval: 60 seconds

**Option 3: Authenticated Status Check**

- Monitor Type: `HTTP(s) - JSON Query`
- URL: `http://your-server:3000/status`
- Headers:
  ```
  Authorization: Bearer your-secret-token
  ```
- JSON Query: `$.status`
- Expected Value: `ok`
- Heartbeat Interval: 120 seconds

## 🐛 Sentry Integration

The service automatically sends errors and performance data to Sentry:

- **Error Tracking**: All unhandled exceptions
- **Performance Monitoring**: Transaction tracing for every request
- **Breadcrumbs**: Detailed conversion logs
- **Context**: File information during conversions

### Sentry Setup

1. Create project in Sentry
2. Copy DSN
3. Add to `.env`:
   ```env
   SENTRY_DSN=https://your-key@sentry.io/project-id
   ```

## 🔒 Security

- **Bearer Token Authentication**: All sensitive endpoints protected, compared
  in constant time; requests are rejected if `VALID_TOKENS` is not configured.
- **Content-based upload validation**: Uploads are accepted only if the _file
  content_ is a PDF (`%PDF-` magic bytes at offset 0, valid header version,
  `%%EOF` trailer). The file extension is never used as a validation criterion,
  and polyglot files (e.g. a GIF or PHP prefix followed by a PDF body) are
  rejected.
- **MIME type check**: Only `application/pdf` / `application/x-pdf` are
  accepted as an additional hurdle on top of the content check.
- **File Size Limits**: `MAX_FILE_SIZE_MB` (default 50 MB), enforced before and
  after reading the body.
- **No command injection**: Ghostscript is invoked via `execFile` without a
  shell. Every argument is either a constant, a value from the version
  whitelist, or a server-generated UUID path — no client-supplied string ever
  reaches the command line.
- **Ghostscript sandbox**: runs with `-dSAFER` and a configurable timeout
  (`GS_TIMEOUT_MS`).
- **No path traversal**: Input and output paths are generated server-side from
  a UUID and additionally verified to stay inside their base directory. The
  original filename is sanitised to `[A-Za-z0-9._-]` and used only for the
  `Content-Disposition` download header.
- **Automatic Cleanup**: Temporary files are deleted, also on error.
- **Non-root User**: Docker container runs with restricted privileges

## 📈 Performance

- **Hono.js Framework**: ~4x faster than Express
- **Async Processing**: Non-blocking I/O operations
- **Ghostscript Optimization**: Efficient PDF processing
- **Memory Management**: Automatic cleanup of temporary files

## 🛠️ Development

### Local Development

```bash
# Install dependencies
pnpm install

# Start development mode
pnpm dev
# Or: NODE_ENV=development node app/server.js

# With Nodemon (auto-restart)
npm install -g nodemon
nodemon app/server.js
```

### Code Quality

The project uses ESLint for code linting, Prettier for code formatting, and Husky for git hooks:

```bash
# Run linter
pnpm lint

# Fix linting issues automatically
pnpm lint:fix

# Format code
pnpm format

# Check code formatting (without modifying files)
pnpm format:check
```

**Pre-commit Hook**: Husky automatically runs formatting check and linter before each commit. If formatting or linting fails, the commit will be blocked.

### Testing

The project uses Vitest for testing. You can run tests locally (requires Ghostscript) or in Docker (recommended if Ghostscript is not installed):

```bash
# Run tests locally (requires Ghostscript installed)
pnpm test              # Watch mode
pnpm test:run          # Run once
pnpm test:coverage     # With coverage

# Run tests in Docker (no Ghostscript required locally)
pnpm test:docker       # Run tests in Docker container
pnpm test:docker:clean # Clean up test containers
```

**Docker Testing:**
The Docker test setup automatically:

- Installs Ghostscript in the container
- Sets up the test environment
- Runs all tests with proper isolation
- Works on any system without requiring local Ghostscript installation

**Test Coverage:**

- Health check endpoints (`/ping`, `/health`)
- Authentication middleware
- PDF conversion endpoint validation
- Status and metrics endpoints
- Error handling (404, etc.)

### Manual API Testing

```bash
# Health check
curl http://localhost:3000/health

# Ping
curl http://localhost:3000/ping

# PDF conversion (requires test.pdf)
curl -X POST \
  -H "Authorization: Bearer your-token" \
  -F "pdf=@test.pdf" \
  -F "version=1.4" \
  http://localhost:3000/convert \
  --output result.pdf
```

## 📦 Docker Commands

### Production Container

```bash
# Build
docker-compose build

# Start
docker-compose up -d

# Logs
docker-compose logs -f

# Status
docker-compose ps

# Stop
docker-compose down

# Rebuild after changes
docker-compose up -d --build

# Shell in container
docker-compose exec pdf-converter sh

# Cleanup
docker-compose down -v
```

### Testing Container

```bash
# Run tests in Docker (no Ghostscript required locally)
pnpm test:docker

# Clean up test containers
pnpm test:docker:clean

# Or manually:
docker-compose -f docker-compose.test.yml up --build --abort-on-container-exit
docker-compose -f docker-compose.test.yml down -v
```

## 🚨 Troubleshooting

### Service won't start

```bash
# Check logs
docker-compose logs pdf-converter

# Check Ghostscript version
docker-compose exec pdf-converter gs --version

# Check permissions
ls -la uploads/ converted/
```

### Conversion fails

- Check if Ghostscript is installed
- Validate PDF file with: `gs -dNOPAUSE -dBATCH -sDEVICE=nullpage input.pdf`
- Check Sentry for detailed error messages

### Memory Issues

```bash
# Set container resource limits
docker-compose up -d --scale pdf-converter=1 --memory="1g" --cpus="2"
```

## 📊 Project Structure

```
pdf-version-converter/
├── app/
│   └── server.js         # Main application file
├── tests/                # Test files
│   ├── auth.test.js      # Authentication tests
│   ├── convert.test.js   # PDF conversion tests
│   ├── errors.test.js    # Error handling tests
│   ├── health.test.js    # Health check tests
│   └── status.test.js    # Status/metrics tests
├── package.json          # Dependencies and scripts
├── .env.example          # Environment variables template
├── .env                  # Environment variables (not in git)
├── .dockerignore         # Docker ignore rules
├── Dockerfile            # Production Docker configuration
├── Dockerfile.test       # Test Docker configuration
├── docker-compose.yml    # Production Docker Compose
├── docker-compose.test.yml # Test Docker Compose
├── vitest.config.js      # Vitest test configuration
├── eslint.config.js      # ESLint configuration
├── .prettierrc.json       # Prettier configuration
├── README.md             # This file
├── LICENSE               # MIT License
├── uploads/              # Temporary upload directory
└── converted/            # Temporary conversion directory
```

## 🔄 Version History

- **1.0.0** - Initial release
  - PDF version conversion
  - Bearer token authentication
  - Sentry integration
  - Health check endpoints
  - Docker support

## 📄 License

MIT License

## 👤 Author

Antonio

## 🤝 Contributing

Pull requests are welcome! For major changes, please open an issue first to discuss what you would like to change.

## 📞 Support

If you encounter any problems, please create a GitHub issue or check Sentry logs.

## 🙏 Acknowledgments

- [Hono.js](https://hono.dev/) - Ultra-fast web framework
- [Ghostscript](https://www.ghostscript.com/) - PDF processing engine
- [Sentry](https://sentry.io/) - Error tracking and performance monitoring
