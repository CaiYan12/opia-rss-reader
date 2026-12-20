[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [Parameter(ParameterSetName = 'Remove', Mandatory = $true)]
  [string]$WorktreePath,

  [Parameter(ParameterSetName = 'Inventory', Mandatory = $true)]
  [string]$AuditRoot,

  [Parameter(ParameterSetName = 'Remove')]
  [switch]$DeleteBranch
)

$ErrorActionPreference = 'Stop'

function Get-FullPathKey {
  param([Parameter(Mandatory = $true)][string]$Path)

  $fullPath = [System.IO.Path]::GetFullPath($Path)
  if ($fullPath.Length -gt 3) {
    $fullPath = $fullPath.TrimEnd([char[]]@('\', '/'))
  }
  return $fullPath
}

function Get-ReparseTargetPath {
  param([Parameter(Mandatory = $true)][System.IO.FileSystemInfo]$Item)

  $targetValue = @($Item.Target) | Select-Object -First 1
  if (-not $targetValue) { return '' }
  if ([System.IO.Path]::IsPathRooted("$targetValue")) {
    return Get-FullPathKey "$targetValue"
  }
  return Get-FullPathKey (Join-Path (Split-Path -Parent $Item.FullName) "$targetValue")
}

function Invoke-GitText {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [string]$WorkingDirectory
  )

  if ($WorkingDirectory) {
    $output = & git -C $WorkingDirectory @Arguments 2>&1
  } else {
    $output = & git @Arguments 2>&1
  }
  if ($LASTEXITCODE -ne 0) {
    throw "git $($Arguments -join ' ') failed with exit code $LASTEXITCODE`n$($output -join "`n")"
  }
  return @($output | ForEach-Object { "$_" })
}

if ($PSCmdlet.ParameterSetName -eq 'Inventory') {
  $auditRootPath = Get-FullPathKey $AuditRoot
  if (-not (Test-Path -LiteralPath $auditRootPath -PathType Container)) {
    throw "Audit root does not exist or is not a directory: $auditRootPath"
  }

  $registeredPaths = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($line in (Invoke-GitText -Arguments @('worktree', 'list', '--porcelain'))) {
    if ($line.StartsWith('worktree ')) {
      [void]$registeredPaths.Add((Get-FullPathKey $line.Substring(9)))
    }
  }

  $repositoryCandidates = @()
  $reparsePoints = @()
  $pendingDirectories = [System.Collections.Generic.Stack[string]]::new()
  $pendingDirectories.Push($auditRootPath)
  while ($pendingDirectories.Count -gt 0) {
    $directory = $pendingDirectories.Pop()
    if (Test-Path -LiteralPath (Join-Path $directory '.git')) {
      $repositoryCandidates += (Get-FullPathKey $directory)
      foreach ($entry in Get-ChildItem -LiteralPath $directory -Force) {
        $item = Get-Item -LiteralPath $entry.FullName -Force
        if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
          $targetPath = Get-ReparseTargetPath $item
          if (-not $targetPath) { $targetPath = '<unknown>' }
          $reparsePoints += [pscustomobject]@{ Path = $item.FullName; Type = $item.LinkType; Target = $targetPath }
        }
      }
      continue
    }

    foreach ($entry in Get-ChildItem -LiteralPath $directory -Directory -Force) {
      $item = Get-Item -LiteralPath $entry.FullName -Force
      if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        $targetPath = Get-ReparseTargetPath $item
        if (-not $targetPath) { $targetPath = '<unknown>' }
        $reparsePoints += [pscustomobject]@{ Path = $item.FullName; Type = $item.LinkType; Target = $targetPath }
      } else {
        $pendingDirectories.Push($item.FullName)
      }
    }
  }

  Write-Host "Registered worktrees found under ${auditRootPath}:"
  $registeredCandidates = @($repositoryCandidates | Where-Object { $registeredPaths.Contains($_) })
  if ($registeredCandidates.Count -eq 0) { Write-Host '  none' }
  foreach ($candidate in $registeredCandidates) { Write-Host "  registered $candidate" }

  Write-Host 'Unregistered Git worktrees or repositories:'
  $orphanCandidates = @($repositoryCandidates | Where-Object { -not $registeredPaths.Contains($_) })
  if ($orphanCandidates.Count -eq 0) { Write-Host '  none' }
  foreach ($candidate in $orphanCandidates) { Write-Host "  inspect $candidate" }

  Write-Host 'Reparse points in discovered repositories:'
  if ($reparsePoints.Count -eq 0) { Write-Host '  none' }
  foreach ($point in $reparsePoints) {
    Write-Host "  $($point.Type) $($point.Path) -> $($point.Target)"
  }
  return
}

$scriptRoot = Get-FullPathKey (Join-Path $PSScriptRoot '..')
$repositoryRoot = (Invoke-GitText -Arguments @('rev-parse', '--show-toplevel') -WorkingDirectory $scriptRoot | Select-Object -First 1)
$repositoryRoot = Get-FullPathKey $repositoryRoot
$requestedPath = Get-FullPathKey $WorktreePath

$worktreeOutput = Invoke-GitText -Arguments @('worktree', 'list', '--porcelain')
$worktrees = @()
$current = $null
foreach ($line in $worktreeOutput) {
  if (-not $line) {
    if ($current) { $worktrees += $current }
    $current = $null
    continue
  }
  if ($line.StartsWith('worktree ')) {
    $current = [ordered]@{ Path = $line.Substring(9); Branch = $null; Bare = $false }
  } elseif ($current -and $line.StartsWith('branch ')) {
    $current.Branch = $line.Substring(7)
  } elseif ($current -and $line -eq 'bare') {
    $current.Bare = $true
  }
}
if ($current) { $worktrees += $current }

$registered = @($worktrees | Where-Object { (Get-FullPathKey $_.Path) -ieq $requestedPath })
if ($registered.Count -ne 1) {
  throw "The requested path is not exactly one registered worktree: $requestedPath"
}
if ($requestedPath -ieq $repositoryRoot) {
  throw 'Refusing to remove the current main worktree.'
}
if (-not (Test-Path -LiteralPath $requestedPath -PathType Container)) {
  throw "The registered worktree directory is missing: $requestedPath"
}

$mainWorktrees = @($worktrees | Where-Object {
  $_.Branch -eq 'refs/heads/main' -and -not $_.Bare
})
if ($mainWorktrees.Count -ne 1) {
  throw "Expected exactly one registered main worktree, found $($mainWorktrees.Count)."
}
$mainRoot = Get-FullPathKey $mainWorktrees[0].Path
$mainModules = Get-FullPathKey (Join-Path $mainRoot 'node_modules')
if (-not (Test-Path -LiteralPath $mainModules -PathType Container)) {
  throw "Main worktree node_modules is missing: $mainModules"
}

$branchName = $null
if ($registered[0].Branch -and $registered[0].Branch.StartsWith('refs/heads/')) {
  $branchName = $registered[0].Branch.Substring(11)
}

$status = Invoke-GitText -Arguments @('status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching') -WorkingDirectory $requestedPath
$rootModules = Get-FullPathKey (Join-Path $requestedPath 'node_modules')
$approvedJunction = $null

$pendingDirectories = [System.Collections.Generic.Stack[string]]::new()
$pendingDirectories.Push($requestedPath)
while ($pendingDirectories.Count -gt 0) {
  $directory = $pendingDirectories.Pop()
  foreach ($entry in Get-ChildItem -LiteralPath $directory -Force) {
    $item = Get-Item -LiteralPath $entry.FullName -Force
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
      $entryPath = Get-FullPathKey $item.FullName
      $targetPath = Get-ReparseTargetPath $item
      if (
        $entryPath -ieq $rootModules -and
        $item.PSIsContainer -and
        $item.LinkType -eq 'Junction' -and
        $targetPath -ieq $mainModules
      ) {
        $approvedJunction = $entryPath
        continue
      }
      if (
        -not $item.PSIsContainer -and
        $item.LinkType -eq 'SymbolicLink' -and
        $targetPath.StartsWith($requestedPath + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $targetPath -PathType Leaf)
      ) {
        continue
      }
      throw "Refusing to remove a worktree with an unrecognized reparse point: $($item.FullName)"
    }
    if ($item.PSIsContainer) {
      if ((Get-FullPathKey $item.FullName) -ieq $rootModules) {
        throw "node_modules exists as a real directory instead of the approved junction: $rootModules"
      }
      $pendingDirectories.Push($item.FullName)
    }
  }
}

$unexpectedStatus = @($status | Where-Object {
  $_ -and -not ($approvedJunction -and $_.Trim() -match '^!! node_modules/?$')
})
if ($unexpectedStatus.Count -gt 0) {
  throw "Refusing to remove a worktree with modified, untracked, or ignored content:`n$($unexpectedStatus -join "`n")"
}
if (($status | Where-Object { $_ -match '^!! node_modules/?$' }) -and -not $approvedJunction) {
  throw 'Git reports ignored node_modules content, but no approved node_modules junction was found.'
}

$runtimeCheck = & node (Join-Path $repositoryRoot 'scripts/electron-runtime.mjs') 2>&1
if ($LASTEXITCODE -ne 0) {
  throw "The main Electron runtime preflight failed. No worktree was removed.`n$($runtimeCheck -join "`n")"
}

$branchDescription = if ($branchName) { $branchName } else { 'detached HEAD' }
Write-Host "Ready to remove clean worktree $requestedPath ($branchDescription)."
if ($approvedJunction) {
  Write-Host "The only approved reparse point targets the main dependencies: $approvedJunction -> $mainModules"
}
Write-Host 'The worktree branch will be retained unless -DeleteBranch is supplied.'
$removeBranch = $false
if ($DeleteBranch -and $branchName) {
  $removeBranch = $PSCmdlet.ShouldProcess($branchName, 'Delete the local branch with git branch -d')
}

if ($PSCmdlet.ShouldProcess($requestedPath, 'Remove the validated Git worktree without force')) {
  if ($approvedJunction) {
    $link = Get-Item -LiteralPath $approvedJunction -Force
    if ($link.LinkType -ne 'Junction' -or (Get-ReparseTargetPath $link) -ine $mainModules) {
      throw "The node_modules junction changed after validation: $approvedJunction"
    }
    # Non-recursive deletion removes the junction itself, never the contents of its target.
    [System.IO.Directory]::Delete($approvedJunction, $false)
    if (Test-Path -LiteralPath $approvedJunction) {
      throw "Failed to remove only the validated node_modules junction. The worktree remains registered: $approvedJunction"
    }
  }

  Invoke-GitText -Arguments @('worktree', 'remove', '--', $requestedPath) | Out-Null
  if (Test-Path -LiteralPath $mainModules -PathType Container) {
    $dependencyCount = @(Get-ChildItem -LiteralPath $mainModules -Force).Count
    if ($dependencyCount -eq 0) {
      throw "Main node_modules became empty after worktree removal: $mainModules"
    }
  } else {
    throw "Main node_modules disappeared after worktree removal: $mainModules"
  }

  $runtimeCheck = & node (Join-Path $repositoryRoot 'scripts/electron-runtime.mjs') 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "The main Electron runtime check failed after worktree removal.`n$($runtimeCheck -join "`n")"
  }
  Write-Host ($runtimeCheck -join "`n")

  if ($removeBranch) {
    Invoke-GitText -Arguments @('branch', '-d', $branchName) | ForEach-Object { Write-Host $_ }
  }
}
