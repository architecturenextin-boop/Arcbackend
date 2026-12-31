# Windows plugin activation

Students enter their dashboard activation key. First registration and registration after a device reset also require the six-digit code sent to their registered email. The installer sends the plugin UUID and device details automatically.

## Build

From the backend directory, run:

```powershell
.\installer\windows\build.ps1
```

The build creates `installer/windows/bin/ArchitectureNextActivation.exe`. The default build uses the local test plugin at `http://localhost:5000/api/v1/`. For distribution supply `-PluginId <plugin-uuid> -ApiBase <production-https-url>` and package the result with the matching plugin.

## Local development

Copy the plugin UUID from its catalog detail URL. Use a verified student account that has downloaded that plugin and generated its activation key.

```powershell
.\installer\windows\bin\ArchitectureNextActivation.exe --plugin-id <plugin-uuid> --api-base http://localhost:5000/api/v1/
```

Enter the activation key and click Activate & Install. After approval, the example displays a success message and exits with code 0. Closing the form or failing activation returns a nonzero exit code.

To launch your own existing Windows installer after approval, provide its path:

```powershell
.\installer\windows\bin\ArchitectureNextActivation.exe --plugin-id <plugin-uuid> --installer "C:\Path\MyPluginSetup.exe"
```

The sample waits for the selected installer to finish and returns its exit code. The default API URL is configured at build time. Deploy the backend and build with its production HTTPS URL before distributing a production installer.

## Integrate into an installer project

Include `ActivationClient.cs`, `DeviceInformation.cs`, and `ActivationForm.cs`. Reference System.Net.Http, System.Web.Extensions, System.Management, System.Windows.Forms, and System.Drawing.

```csharp
using (var client = new ActivationClient("https://api.architecturenext.in/api/v1/"))
using (var form = new ActivationForm(client, pluginId))
{
    if (form.ShowDialog() != DialogResult.OK)
        return;

    InstallPlugin();
}
```

Embed the matching catalog UUID in each installer. The client calls `plugins/activate/request-otp` and checks the returned plugin UUID. On `OTP_REQUIRED`, it sends the emailed code to `plugins/activate/verify-otp` with the same device identifier and challenge ID. Continue only on `ACTIVATED` for the matching plugin. A repeat install on the registered device receives immediate approval.

The hardware UUID comes from Windows WMI. Missing, zero and all-ones UUIDs block activation. The server binds the supplied identifier on the first approved request. An activation gate around an independent setup executable can be bypassed by launching that executable directly. To enforce licensing on copied installations, integrate the check into your own plugin and installer source. Hardware-backed device proof requires a separate protocol supported by both the client and backend.
