param(
  [Parameter(Mandatory)][string]$Evidence,
  [Parameter(Mandatory)][string]$InspectorPython
)
$ErrorActionPreference = 'Stop'
# Measure available physical memory independently of Node's heap and process working sets.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Poc08Memory {
  [StructLayout(LayoutKind.Sequential)]
  public struct Status {
    public uint Length, Load;
    public ulong Total, Available, TotalPage, AvailablePage, TotalVirtual, AvailableVirtual, AvailableExtended;
  }
  [DllImport("kernel32.dll", SetLastError=true)]
  private static extern bool GlobalMemoryStatusEx(ref Status s);
  public static ulong Available() {
    var status = new Status();
    status.Length = (uint)Marshal.SizeOf<Status>();
    if (!GlobalMemoryStatusEx(ref status)) throw new System.ComponentModel.Win32Exception();
    return status.Available;
  }
}
"@
$root = (Get-Location).Path
$trial = (Resolve-Path experiments/poc-08/trial.mjs).Path
$inspector = (Resolve-Path experiments/poc-08/verify-artifact.py).Path
$node = (Get-Command node.exe).Source
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
$Evidence = (Resolve-Path -LiteralPath $Evidence).Path

function Add-Record($record) {
  $record | ConvertTo-Json -Depth 8 -Compress | Add-Content -LiteralPath "$Evidence/matrix.jsonl" -Encoding utf8
}
function RunningTree([int]$processId) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId
  $ids = [System.Collections.Generic.HashSet[int]]::new()
  [void]$ids.Add($processId)
  do {
    $prior = $ids.Count
    foreach($p in $all){ if($ids.Contains([int]$p.ParentProcessId)){[void]$ids.Add([int]$p.ProcessId)} }
  } while ($ids.Count -ne $prior)
  Get-Process -Id @($ids) -ErrorAction SilentlyContinue
}

function Run-Trial([string]$kind,[int]$size,[string]$mode) {
  $record = @{workload=$kind;target=$size;stage=$mode;status='Blocked';readyMiB=[math]::Round([Poc08Memory]::Available()/1MB,1)}
  $browser = $mode -in @('pdf','capture')
  $minimum = if($browser){1024}else{512}
  $floor = if($browser){512}else{384}
  $timeout = if($browser){75}else{30}
  $maxWorkingSet = if($browser){700MB}else{310MB}
  if($record.readyMiB -lt $minimum){
    $record.reason = "Preflight available RAM below $minimum MiB."
    Add-Record $record
    return $false
  }
  if(@(Get-PSDrive -Name C,D,G | Where-Object Free -LT 2GB).Count){
    $record.reason = 'Less than 2 GiB free on a benchmark drive.'
    Add-Record $record
    return $false
  }
  $prefix = "$Evidence/$kind-$size-$mode"
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $proc = Start-Process -FilePath $node -ArgumentList @('--max-old-space-size=192',"`"$trial`"",$kind,$size,$mode,"`"$Evidence`"") `
    -WorkingDirectory $root -RedirectStandardOutput "$prefix.out.log" -RedirectStandardError "$prefix.err.log" -WindowStyle Hidden -PassThru
  $null = $proc.Handle
  $peak = 0
  $diskPeak = 0
  $minimumAvailable = $record.readyMiB
  while (-not $proc.HasExited) {
    $workingSet = if($browser) { (RunningTree $proc.Id | Measure-Object WorkingSet64 -Sum).Sum } else {
      (Get-Process -Id $proc.Id -ErrorAction SilentlyContinue).WorkingSet64
    }
    $peak = [math]::Max($peak,[long]$workingSet)
    $available = [math]::Round([Poc08Memory]::Available()/1MB,1)
    $minimumAvailable = [math]::Min($minimumAvailable,$available)
    $disk = (Get-ChildItem -LiteralPath $Evidence -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
    $diskPeak = [math]::Max($diskPeak,[long]$disk)
    if($available -lt $floor -or $peak -gt $maxWorkingSet -or $sw.Elapsed.TotalSeconds -ge $timeout -or $disk -gt 128MB){
      $record.reason = "Safety stop: floor ${floor} MiB, process cap $($maxWorkingSet/1MB) MiB, wall cap ${timeout}s, evidence cap 128 MiB."
      if(-not $proc.HasExited){ & taskkill.exe /PID $proc.Id /T /F *> "$prefix.stop.log" }
      $proc.WaitForExit()
      break
    }
    Start-Sleep -Milliseconds 250
    $proc.Refresh()
  }
  $proc.WaitForExit()
  $record.wallMs = [math]::Round($sw.Elapsed.TotalMilliseconds,1)
  $record.sampledPeakWorkingSetMiB = if($peak){[math]::Round($peak/1MB,1)}else{$null}
  $record.sampledEvidenceTreePeakBytes = if($diskPeak){$diskPeak}else{$null}
  $record.minimumAvailableMiB = $minimumAvailable
  $record.exit = $proc.ExitCode
  if(-not $record.reason -and (Test-Path -LiteralPath "$prefix.json")){
    $trialResult = Get-Content -LiteralPath "$prefix.json" -Raw | ConvertFrom-Json
    $record.result = $trialResult
    $record.status = if($trialResult.error -or $proc.ExitCode -ne 0){'Failed'}else{'Pass'}
    foreach($prop in $trialResult.stages.PSObject.Properties){
      if($prop.Value.status -eq 'Failed'){$record.status='Partial'}
    }
    if($trialResult.stages.validation.status -ne 'Pass'){
      $record.status='Blocked'
      $record.reason=$trialResult.stages.validation.reason
    }
    if($mode -in @('pdf','docx') -and (Test-Path -LiteralPath "$Evidence/$kind-$size.$mode")){
      $outputPath = "$Evidence/$kind-$size.$mode"
      if([Poc08Memory]::Available() -ge 512MB){
        & $InspectorPython $inspector $outputPath $kind $size *> "$prefix.verify.log"
        if($LASTEXITCODE -eq 0){
          $verification=Get-Content -LiteralPath "$outputPath.verification.json" -Raw | ConvertFrom-Json
          $record.pages=$verification.pages
          $record.fidelity=$verification
          if(-not $verification.section.exactOrder -or -not $verification.end.exactOrder -or
             $verification.imageDraws -ne $verification.expectedImageDraws -or
             ($kind -eq 'mixed' -and $verification.unicodeExact -ne $size) -or
             ($kind -eq 'mixed' -and $mode -eq 'docx' -and ($verification.equations -ne $size -or $verification.tableCount -ne $size -or $verification.codeExactBlocks -ne $size)) -or
             ($mode -eq 'pdf' -and $verification.pages -ne $size)){
            $record.status='Partial'
          }
        }else{$record.status='Partial'; $record.reason='Artifact structural verification failed.'}
      }else{$record.status='Partial'; $record.reason='Artifact verification skipped due to low available memory.'}
    }
  } elseif(-not $record.reason){
    $record.status='Failed'
    $record.reason='Child did not write a result.'
  }
  Add-Record $record
  return ($mode -eq 'pdf' -and $record.pages -eq $size -and $record.fidelity.section.exactOrder -and $record.fidelity.end.exactOrder)
}

foreach($kind in 'text','mixed','image'){
  $escalate = $true
  foreach($size in 100,500,1000){
    if(-not $escalate){
      Add-Record @{workload=$kind;target=$size;stage='all';status='Blocked';reason='Previous target lacked a verified, resource-safe PDF of the target size.'}
      continue
    }
    [void](Run-Trial $kind $size 'source')
    [void](Run-Trial $kind $size 'docx')
    if($kind -eq 'text'){[void](Run-Trial $kind $size 'capture')}
    else{Add-Record @{workload=$kind;target=$size;stage='capture';status='Blocked';reason='The static capture prototype has no equivalent image/math mapping.'}}
    $escalate = Run-Trial $kind $size 'pdf'
  }
}
