# Terminal's shell integration for PowerShell, dot-sourced after the person's
# profiles by -NoExit -Command. It prints the marks src/marks.ts reads, each
# carrying this run's token, and takes a command Terminal dispatches as one
# line placed whole in PSReadLine's buffer. It writes nothing into the
# person's files, and keeps the token out of the environment: a program the
# shell runs can't print a mark Terminal trusts.

if ($Global:__mt_token) { return }
$Global:__mt_dir = $env:MATTER_TERMINAL_DIR
Remove-Item Env:\MATTER_TERMINAL_DIR -ErrorAction SilentlyContinue
if (-not $Global:__mt_dir) { return }
$__mt_file = Join-Path $Global:__mt_dir 'token'
if (-not (Test-Path -LiteralPath $__mt_file)) { return }
$Global:__mt_token = ([System.IO.File]::ReadAllText($__mt_file)).Trim()
Remove-Item -LiteralPath $__mt_file -Force
Remove-Variable __mt_file
if ($Global:__mt_token -notmatch '^[0-9a-f]{32}$') {
  Remove-Variable -Scope Global __mt_token
  return
}

# A value escaped so it can't end the mark: \ as \\, ; and controls as \xHH.
function Global:__mt_Escape([string]$Text) {
  $out = [System.Text.StringBuilder]::new()
  foreach ($char in $Text.ToCharArray()) {
    $code = [int]$char
    if ($char -eq [char]92) { [void]$out.Append('\\') }
    elseif ($char -eq ';' -or $code -lt 32 -or $code -eq 127) { [void]$out.Append(('\x{0:x2}' -f $code)) }
    else { [void]$out.Append($char) }
  }
  $out.ToString()
}

# One mark: the OSC number, the token, then its fields; the token is added here.
function Global:__mt_Mark([string]$Osc, [string]$Fields) {
  "$([char]27)]$Osc;mt=$Global:__mt_token;$Fields$([char]7)"
}

$Global:__mt_running = $false
$Global:__mt_gen = 0
$Global:__mt_run = $null
$Global:__mt_exitBefore = $null
$Global:__mt_userPrompt = $function:prompt

# The status of what ran: a cmdlet's success, or a native program's own exit
# code when it set one.
function Global:prompt {
  $ok = $global:?
  $native = $global:LASTEXITCODE
  $marks = ''
  if ($Global:__mt_running) {
    $code = if ($ok) { 0 }
      elseif ($native -is [int] -and $native -ne 0 -and $native -ne $Global:__mt_exitBefore) { $native }
      else { 1 }
    $marks += __mt_Mark '133' "D;$code"
    $Global:__mt_running = $false
  }
  $Global:__mt_run = $null
  $Global:__mt_gen += 1
  $marks += __mt_Mark '133' "A;cwd=$(__mt_Escape $PWD.ProviderPath);gen=$Global:__mt_gen"
  $marks += __mt_Mark '133' "B"
  $shown = if ($Global:__mt_userPrompt) { & $Global:__mt_userPrompt } else { "PS $($PWD.ProviderPath)> " }
  $global:LASTEXITCODE = $native
  "$marks$shown"
}

$Global:__mt_dispatches = 0
if (Get-Module -Name PSReadLine) {
  $Global:__mt_dispatches = 1
  # PSReadLine 2.2 and later (PowerShell 7.3 and later) read a line only when
  # told the last command's status; 2.0 and 2.1 (Windows PowerShell's) take
  # no status. Called the other way, ReadLine fails and every line is empty.
  $Global:__mt_lastStatus = [bool](
    @([Microsoft.PowerShell.PSConsoleReadLine]::ReadLine.OverloadDefinitions) -match 'lastRunStatus')

  # The line the person entered, as PSReadLine read it, starts a command.
  function Global:PSConsoleHostReadLine {
    # First, as PSReadLine's own does: anything run before resets it.
    $status = $?
    $line = if ($Global:__mt_lastStatus) {
      [Microsoft.PowerShell.PSConsoleReadLine]::ReadLine($Host.Runspace, $ExecutionContext, $status)
    } else {
      [Microsoft.PowerShell.PSConsoleReadLine]::ReadLine($Host.Runspace, $ExecutionContext)
    }
    if ($line.Trim().Length -gt 0) {
      $fields = "C;cl=$(__mt_Escape $line)"
      if ($Global:__mt_run) { $fields += ";run=$Global:__mt_run"; $Global:__mt_run = $null }
      $Global:__mt_exitBefore = $global:LASTEXITCODE
      $Global:__mt_running = $true
      [Console]::Write((__mt_Mark '133' $fields))
    }
    $line
  }

  # Terminal dispatches a command by writing it to a file of this run's own
  # and pressing a key nobody types (Ctrl+Alt+Shift+F12). It runs only from an
  # empty line; else the line stays as it was and Terminal hears why.
  Set-PSReadLineKeyHandler -Chord 'Ctrl+Alt+Shift+F12' -ScriptBlock {
    $file = Join-Path $Global:__mt_dir 'run'
    if (-not (Test-Path -LiteralPath $file)) { return }
    $payload = [System.IO.File]::ReadAllText($file)
    Remove-Item -LiteralPath $file -Force
    $parts = $payload.Split("`n", 4)
    if ($parts.Count -lt 4 -or -not $parts[0]) { return }
    $run = $parts[0]
    $command = $parts[3]
    $line = $null
    $cursor = $null
    [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
    $why = $null
    if ($parts[1] -ne "$Global:__mt_gen" -or $parts[2] -ne (__mt_Escape $PWD.ProviderPath)) { $why = 'drift' }
    elseif ($line.Length -gt 0) { $why = 'line' }
    if ($why) {
      [Console]::Write((__mt_Mark '6973' "refused;run=$run;why=$why"))
      return
    }
    $Global:__mt_run = $run
    [Microsoft.PowerShell.PSConsoleReadLine]::Insert($command)
    [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
  }
}

[Console]::Write((__mt_Mark '6973' "hello;shell=powershell;dispatch=$Global:__mt_dispatches"))
