#Requires -Version 5.1
<#
  Recruiter Sim - instalador para Windows

  Uso (no PowerShell, dentro da pasta do projeto):
      powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "    $msg" -ForegroundColor Green }
function Write-Note($msg) { Write-Host "    $msg" -ForegroundColor Yellow }
function Ask-YesNo([string]$question, [bool]$default = $false) {
    $suffix = if ($default) { "[S/n]" } else { "[s/N]" }
    $answer = Read-Host "    $question $suffix"
    if ([string]::IsNullOrWhiteSpace($answer)) { return $default }
    $a = $answer.Trim().ToLower()
    return ($a.StartsWith("s") -or $a.StartsWith("y"))
}
function Set-EnvValue([string]$text, [string]$key, [string]$value) {
    $line = "$key=$value"
    $rx = [regex]::new("(?m)^" + [regex]::Escape($key) + "=.*$")
    if ($rx.IsMatch($text)) {
        $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $line }.GetNewClosure()
        return $rx.Replace($text, $evaluator, 1)
    }
    return $text.TrimEnd() + "`n$line`n"
}

Write-Host ""
Write-Host "  Recruiter Sim - instalador" -ForegroundColor White
Write-Host "  Simulador de entrevista tecnica por voz" -ForegroundColor DarkGray

# ------------------------------------------------------------------ 1. Python
Write-Step "Procurando Python 3.10 ou mais novo"
$candidates = @(
    @{ Exe = "py";      Args = @("-3.12") },
    @{ Exe = "py";      Args = @("-3.11") },
    @{ Exe = "py";      Args = @("-3.10") },
    @{ Exe = "py";      Args = @("-3") },
    @{ Exe = "python";  Args = @() },
    @{ Exe = "python3"; Args = @() }
)
$py = $null; $pyVer = $null
foreach ($c in $candidates) {
    if (-not (Get-Command $c.Exe -ErrorAction SilentlyContinue)) { continue }
    try {
        $ver = & $c.Exe @($c.Args) -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
    } catch { continue }
    if ($LASTEXITCODE -ne 0 -or -not $ver) { continue }
    $parts = "$ver".Trim().Split(".")
    if ([int]$parts[0] -eq 3 -and [int]$parts[1] -ge 10) { $py = $c; $pyVer = "$ver".Trim(); break }
}
if (-not $py) {
    Write-Host "    Python 3.10+ nao encontrado." -ForegroundColor Red
    Write-Host "    Instale o Python 3.12 em https://www.python.org/downloads/"
    Write-Host "    (na instalacao, marque 'Add python.exe to PATH') e rode este instalador de novo."
    exit 1
}
Write-Ok "Python $pyVer encontrado"

# ------------------------------------------------------------------ 2. Ambiente virtual
Write-Step "Criando o ambiente virtual (.venv)"
$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (Test-Path $venvPy) {
    Write-Ok "Ja existe, reaproveitando"
} else {
    & $py.Exe @($py.Args) -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw "Falha ao criar o ambiente virtual." }
    Write-Ok "Criado"
}

# ------------------------------------------------------------------ 3. Dependencias
Write-Step "Instalando dependencias (pode levar alguns minutos)"
& $venvPy -m pip install --upgrade pip --quiet --disable-pip-version-check
& $venvPy -m pip install -r requirements.txt --disable-pip-version-check
if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar as dependencias. Veja as mensagens acima." }
Write-Ok "Dependencias instaladas"

# ------------------------------------------------------------------ 4. Voz neural (opcional)
Write-Step "Voz da IA"
Write-Host "    Padrao: voz do proprio navegador (funciona sem instalar nada)."
Write-Host "    Opcional: voz neural Kokoro, mais natural (~2 GB, exige o eSpeak NG)."
$useKokoro = $false
if (Ask-YesNo "Instalar a voz neural Kokoro?" $false) {
    $minor = [int]($pyVer.Split(".")[1])
    if ($minor -ge 13) {
        Write-Note "O Kokoro ainda nao suporta Python $pyVer (precisa de 3.10 a 3.12)."
        Write-Note "Instale o Python 3.12, apague a pasta .venv e rode o instalador de novo."
    } else {
        & $venvPy -m pip install -r requirements-voice.txt --disable-pip-version-check
        if ($LASTEXITCODE -ne 0) {
            Write-Note "Falha ao instalar o Kokoro; seguindo com a voz do navegador."
        } else {
            $espeak = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) |
                Where-Object { $_ } |
                ForEach-Object { Join-Path $_ "eSpeak NG\libespeak-ng.dll" } |
                Where-Object { Test-Path $_ } | Select-Object -First 1
            if ($espeak) {
                $useKokoro = $true
                Write-Ok "Kokoro instalado e eSpeak NG encontrado"
            } else {
                Write-Note "Kokoro instalado, mas falta o eSpeak NG (necessario para a voz em portugues)."
                Write-Note "Baixe o arquivo .msi (x64) na secao Assets da pagina que vai abrir e instale."
                Write-Note "Depois, troque TTS_ENGINE=browser por TTS_ENGINE=kokoro no arquivo .env."
                if (Ask-YesNo "Abrir a pagina de download agora?" $true) {
                    Start-Process "https://github.com/espeak-ng/espeak-ng/releases/latest"
                }
            }
        }
    }
}

# ------------------------------------------------------------------ 5. Configuracao (.env)
Write-Step "Configurando o modelo de IA"
$envPath = Join-Path $PSScriptRoot ".env"
$configure = $true
if (Test-Path $envPath) {
    $configure = Ask-YesNo "Ja existe um .env. Reconfigurar o modelo de IA?" $false
}
if ($configure) {
    Write-Host "    1) Gemini    - chave gratuita em https://aistudio.google.com/apikey"
    Write-Host "    2) Anthropic - chave em https://console.anthropic.com (cobranca por uso)"
    Write-Host "    3) OpenAI    - chave em https://platform.openai.com"
    Write-Host "    4) Ollama    - roda no seu computador, gratis, sem chave (https://ollama.com)"
    $choice = Read-Host "    Escolha [1]"
    if ([string]::IsNullOrWhiteSpace($choice)) { $choice = "1" }

    switch ($choice.Trim()) {
        "2" { $provider = "anthropic"; $baseUrl = ""; $model = "claude-sonnet-5-5"; $effort = ""; $needsKey = $true }
        "3" { $provider = "openai"; $baseUrl = "https://api.openai.com/v1"; $model = ""; $effort = ""; $needsKey = $true }
        "4" { $provider = "ollama"; $baseUrl = ""; $model = "qwen2.5:7b"; $effort = ""; $needsKey = $false }
        default { $provider = "openai"; $baseUrl = "https://generativelanguage.googleapis.com/v1beta/openai"; $model = "gemini-3.8-flash"; $effort = "low"; $needsKey = $true }
    }

    $prompt = if ($model) { "    Modelo [$model]" } else { "    Nome do modelo" }
    $typed = Read-Host $prompt
    if (-not [string]::IsNullOrWhiteSpace($typed)) { $model = $typed.Trim() }

    $apiKey = ""
    if ($needsKey) {
        while ($true) {
            $secure = Read-Host "    Cole sua chave de API (ela nao aparece na tela)" -AsSecureString
            $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
            try { $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim().Trim('"', "'") }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
            if (-not $apiKey) {
                Write-Note "Sem chave por enquanto: preencha LLM_API_KEY no .env depois."
                break
            }
            # Mostra so o comeco e o fim: alguns terminais perdem o 1o caractere ao colar em campo oculto.
            $preview = if ($apiKey.Length -gt 10) { $apiKey.Substring(0, 4) + "..." + $apiKey.Substring($apiKey.Length - 4) } else { "(muito curta)" }
            Write-Host "    Chave recebida: $preview  ($($apiKey.Length) caracteres)"
            if (Ask-YesNo "O comeco e o fim conferem com a sua chave?" $true) { break }
            Write-Note "Vamos tentar de novo. Dica: clique com o botao direito para colar."
        }
    }

    $text = if (Test-Path $envPath) { [IO.File]::ReadAllText($envPath) } else { [IO.File]::ReadAllText((Join-Path $PSScriptRoot ".env.example")) }
    $text = Set-EnvValue $text "LLM_PROVIDER" $provider
    $text = Set-EnvValue $text "LLM_BASE_URL" $baseUrl
    $text = Set-EnvValue $text "LLM_API_KEY" $apiKey
    $text = Set-EnvValue $text "LLM_MODEL" $model
    $text = Set-EnvValue $text "LLM_REASONING_EFFORT" $effort
    if ($useKokoro) { $text = Set-EnvValue $text "TTS_ENGINE" "kokoro" }
    [IO.File]::WriteAllText($envPath, $text, [Text.UTF8Encoding]::new($false))
    Write-Ok "Configuracao salva em .env"

    if ($provider -eq "ollama") {
        if (Get-Command ollama -ErrorAction SilentlyContinue) {
            if (Ask-YesNo "Baixar o modelo $model no Ollama agora?" $true) { & ollama pull $model }
        } else {
            Write-Note "Instale o Ollama em https://ollama.com e rode:  ollama pull $model"
        }
    }
} elseif ($useKokoro) {
    $text = Set-EnvValue ([IO.File]::ReadAllText($envPath)) "TTS_ENGINE" "kokoro"
    [IO.File]::WriteAllText($envPath, $text, [Text.UTF8Encoding]::new($false))
    Write-Ok "Voz Kokoro ativada no .env"
}

# ------------------------------------------------------------------ Pronto
Write-Host ""
Write-Host "  Instalacao concluida!" -ForegroundColor Green
Write-Host "  Para iniciar sempre que quiser:" -ForegroundColor White
Write-Host "      powershell -ExecutionPolicy Bypass -File .\start.ps1"
Write-Host ""
if (Ask-YesNo "Iniciar agora?" $true) {
    & $venvPy run.py
}
