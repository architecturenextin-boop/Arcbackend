param(
    [Guid]$PluginId = '11ca8585-7f85-4bbb-9518-8634dfa4856b',
    [string]$ApiBase = 'http://localhost:5000/api/v1/'
)
$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    throw 'The Windows .NET Framework C# compiler is required.'
}

$output = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$apiUri = [Uri]$ApiBase
if (-not $apiUri.IsAbsoluteUri -or ($apiUri.Scheme -ne 'https' -and ($apiUri.Scheme -ne 'http' -or -not $apiUri.IsLoopback))) {
    throw 'Use an HTTPS API URL or localhost for development.'
}
$settings = Join-Path $output 'BuildSettings.cs'
$escapedApi = $apiUri.AbsoluteUri.Replace('"', '""')
$settingsSource = @"
namespace ArchitectureNext.Installer {
    internal static class BuildSettings {
        internal const string PluginId = "$PluginId";
        internal const string ApiBase = @"$escapedApi";
    }
}
"@
Set-Content -LiteralPath $settings -Value $settingsSource -Encoding UTF8
$sources = @('ActivationClient.cs', 'DeviceInformation.cs', 'ActivationForm.cs', 'Program.cs') |
    ForEach-Object { Join-Path $PSScriptRoot $_ }
$sources += $settings
$references = @('System.Net.Http.dll', 'System.Web.Extensions.dll', 'System.Management.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll')
$fileName = 'ArchitectureNextActivation.exe'
$compilerArguments = @('/nologo', '/target:winexe', '/optimize+', ('/out:' + (Join-Path $output $fileName)))
$compilerArguments += $references | ForEach-Object { '/reference:' + (Join-Path $framework $_) }
$compilerArguments += $sources
& $compiler @compilerArguments
if ($LASTEXITCODE -ne 0) { throw 'Windows activation build failed.' }
Write-Output ('Built ' + (Join-Path $output $fileName))
