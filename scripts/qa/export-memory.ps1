param([int]$RootId,[string]$StopFile)
$peak = 0
$count = 0
$gpuPeak = $null
$gpuReads = 0
$baseline = @{}
$lastCpu = @{}
$watch = [Diagnostics.Stopwatch]::StartNew()
do {
    $rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime -ErrorAction Stop)
    $ids = @($RootId)
    $sum = 0L
    $treeIds = @()
    while ($ids.Count) {
        $treeIds += $ids
        foreach ($row in $rows | Where-Object { $_.ProcessId -in $ids }) {
            $key = [string]$row.ProcessId
            $ticks = [long]$row.KernelModeTime + [long]$row.UserModeTime
            if (!$baseline.ContainsKey($key)) { $baseline[$key] = $(if ($count -eq 0) { $ticks } else { 0L }) }
            $lastCpu[$key] = $ticks - $baseline[$key]
        }
        $sum += [long](($rows | Where-Object { $_.ProcessId -in $ids } | Measure-Object WorkingSetSize -Sum).Sum)
        $ids = @($rows | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -ne $PID } | ForEach-Object ProcessId)
    }
    $peak = [Math]::Max([long]$peak,$sum)
    if ($count % 8 -eq 0) {
        try {
            $engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage -ErrorAction Stop | Where-Object { $_.Name -match "^pid_(\d+)_" -and [int]$Matches[1] -in $treeIds })
            if ($engines.Count) {
                $current = ($engines | Measure-Object UtilizationPercentage -Maximum).Maximum
                $gpuPeak = [math]::Max([double]$gpuPeak,[double]$current)
                $gpuReads++
            }
        } catch {}
    }
    $count++
    Start-Sleep -Milliseconds 400
} until (Test-Path -LiteralPath $StopFile)
$seconds = (($lastCpu.Values | Measure-Object -Sum).Sum) / 10000000
@{peakWorkingSetBytes=$peak; memorySamples=$count; sampledGpuEnginePeakPercent=$gpuPeak; gpuSamples=$gpuReads; sampledCpuSeconds=$seconds; meanCpuCores=$seconds/$watch.Elapsed.TotalSeconds} | ConvertTo-Json -Compress
