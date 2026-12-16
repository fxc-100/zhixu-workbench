param([switch]$Console)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = 'http://127.0.0.1:8766/'
function Test-Workbench {
  try {
    $status = Invoke-RestMethod -Uri ($url + 'api/ai/status') -TimeoutSec 2
    $page = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return ($null -ne $status.configured -and $page.Content -match '知序.*论文工作台' -and $page.Content -match 'ai-chat\.js')
  } catch { return $false }
}
function Test-WorkbenchNode([string]$Executable) {
  $result = & $Executable --no-warnings (Join-Path $PSScriptRoot 'runtime-check.cjs')
  return ($LASTEXITCODE -eq 0 -and $result -contains 'OK')
}
function Get-WorkbenchRuntimes {
  $nodePaths = @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
  $node = $nodePaths | Where-Object { Test-WorkbenchNode $_ } | Select-Object -First 1
  $python = $null
  foreach ($nodePath in $nodePaths) {
    $dependencies = Split-Path (Split-Path (Split-Path $nodePath))
    $candidate = Join-Path $dependencies 'python\python.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $python = $candidate; break }
  }
  if (-not $node -or -not $python) {
    $packages = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Sort-Object Version -Descending
    foreach ($package in $packages) {
      if (-not $package.InstallLocation) { continue }
      $bundledNode = Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe'
      $bundledPython = Join-Path $package.InstallLocation 'dependencies\python\python.exe'
      if (-not $node -and (Test-Path -LiteralPath $bundledNode -PathType Leaf) -and (Test-WorkbenchNode $bundledNode)) { $node = $bundledNode }
      if (-not $python -and (Test-Path -LiteralPath $bundledPython -PathType Leaf)) { $python = $bundledPython }
      if ($node -and $python) { break }
    }
  }
  if (-not $node) { throw '未找到通过自检的 Node.js 24+，请检查 SQLite、Pi 和 PDF 解析依赖。' }
  if (-not $python) {
    $python = Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue |
      Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\python.exe' } |
      Select-Object -First 1 -ExpandProperty Source
  }
  if (-not $python) { throw '没有找到可用的 Python，请检查 Python 或 Codex 运行时是否已安装。' }
  return @{ Node = $node; Python = $python }
}
try {
  if ($Console -or -not (Test-Workbench)) {
    $runtime = Get-WorkbenchRuntimes
    $env:Path = (Split-Path -Parent $runtime.Node) + ';' + $env:Path
    $env:ZHIXU_NODE = $runtime.Node
    $env:PORT = '8766'
    $entry = Join-Path $PSScriptRoot 'start-live.py'
    if ($Console) {
      & $runtime.Python $entry
      exit $LASTEXITCODE
    }
    $process = Start-Process -FilePath $runtime.Python -ArgumentList @('"' + $entry + '"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
      Start-Sleep -Milliseconds 250
      if (Test-Workbench) { $ready = $true; break }
      if ($process.HasExited) { break }
    }
    if (-not $ready) { throw '本地服务启动失败。请检查 8766 端口是否被占用，并尝试运行“启动论文工作台-真实检索.cmd”查看错误。' }
  }
  if ($env:WB_NO_OPEN -ne '1') { Start-Process $url }
} catch {
  if ($Console -or $env:WB_NO_OPEN -eq '1') {
    Write-Error $_.Exception.Message -ErrorAction Continue
  } else {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, '论文工作台启动失败', 'OK', 'Error') | Out-Null
  }
  exit 1
}
