using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Windows.Forms;

namespace ArchitectureNext.Installer
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;

            try
            {
                var options = ParseOptions(args);
                string id;
                Guid pluginId;
                if (!options.TryGetValue("--plugin-id", out id)) id = BuildSettings.PluginId;
                if (!Guid.TryParse(id, out pluginId) || pluginId == Guid.Empty)
                    throw new ArgumentException("Provide --plugin-id with the UUID of a plugin from the admin catalog.");

                string apiBase;
                if (!options.TryGetValue("--api-base", out apiBase))
                    apiBase = BuildSettings.ApiBase;

                string installer;
                if (options.TryGetValue("--installer", out installer))
                {
                    installer = Path.GetFullPath(installer);
                    string extension = Path.GetExtension(installer).ToLowerInvariant();
                    if (!File.Exists(installer) || (extension != ".exe" && extension != ".msi"))
                        throw new ArgumentException("Choose an existing EXE or MSI installer.");
                }

                using (var client = new ActivationClient(apiBase))
                using (var form = new ActivationForm(client, pluginId))
                {
                    if (form.ShowDialog() != DialogResult.OK) return 1;
                }

                if (installer != null)
                {
                    // The installer is launched only after the server approves activation.
                    using (var process = Process.Start(new ProcessStartInfo
                    {
                        FileName = installer,
                        WorkingDirectory = Path.GetDirectoryName(installer),
                        UseShellExecute = true
                    }))
                    {
                        if (process == null) throw new InvalidOperationException("Installer could not be started.");
                        process.WaitForExit();
                        return process.ExitCode;
                    }
                }
                else
                {
                    MessageBox.Show("Activation approved. Your installer can now continue.",
                        "ArchitectureNext", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                return 0;
            }
            catch (Exception error)
            {
                string message = error is ArgumentException ? error.Message : "The activation application could not continue.";
                MessageBox.Show(message, "ArchitectureNext", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static Dictionary<string, string> ParseOptions(string[] args)
        {
            var options = new Dictionary<string, string>(StringComparer.Ordinal);
            if (args.Length % 2 != 0) throw new ArgumentException("Arguments must contain a name and value.");
            for (int i = 0; i < args.Length; i += 2)
            {
                string name = args[i];
                if ((name != "--plugin-id" && name != "--api-base" && name != "--installer") ||
                    options.ContainsKey(name))
                    throw new ArgumentException("Unknown or duplicate option.");
                options.Add(name, args[i + 1]);
            }
            return options;
        }
    }
}
