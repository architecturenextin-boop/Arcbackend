using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ArchitectureNext.Installer
{
    public sealed class ActivationException : Exception
    {
        public ActivationException(string message) : base(message) { }
    }

    public sealed class ActivationClient : IDisposable
    {
        private readonly HttpClient http;
        private readonly Uri apiBase;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();

        public ActivationClient(string apiBaseUrl)
        {
            Uri parsed;
            if (!Uri.TryCreate(apiBaseUrl.TrimEnd('/') + "/", UriKind.Absolute, out parsed) ||
                !String.IsNullOrEmpty(parsed.UserInfo) || !String.IsNullOrEmpty(parsed.Query) ||
                !String.IsNullOrEmpty(parsed.Fragment) ||
                (parsed.Scheme != Uri.UriSchemeHttps &&
                 !(parsed.Scheme == Uri.UriSchemeHttp && parsed.IsLoopback)))
            {
                throw new ArgumentException("Use an HTTPS API URL or localhost for development.");
            }
            apiBase = parsed;
            // A redirected request must never forward an activation key.
            http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
            http.Timeout = TimeSpan.FromSeconds(30);
        }

        public async Task<Guid?> BeginActivationAsync(Guid pluginId, string activationKey, DeviceInformation device)
        {
            if (pluginId == Guid.Empty || String.IsNullOrWhiteSpace(activationKey) || device == null)
                throw new ActivationException("Plugin ID and activation key are required.");

            var result = await PostAsync("plugins/activate/request-otp", new
            {
                plugin_id = pluginId.ToString("D"),
                activation_key = activationKey.Trim().ToUpperInvariant(),
                device_id = device.Id,
                device_name = device.Name,
                operating_system = device.OperatingSystem
            });
            VerifyPluginIdentity(result, pluginId);
            if (ReadString(result, "status") == "ACTIVATED") return null;
            Guid challenge;
            if (ReadString(result, "status") != "OTP_REQUIRED" ||
                !Guid.TryParse(ReadString(result, "challenge_id"), out challenge) || challenge == Guid.Empty)
                throw new ActivationException("The server did not issue an activation request.");
            return challenge;
        }

        public async Task VerifyOtpAsync(Guid pluginId, Guid challenge, string otp, DeviceInformation device)
        {
            var result = await PostAsync("plugins/activate/verify-otp", new
            {
                plugin_id = pluginId.ToString("D"),
                challenge_id = challenge.ToString("D"),
                device_id = device.Id,
                otp = otp
            });
            VerifyPluginIdentity(result, pluginId);
            if (ReadString(result, "status") != "ACTIVATED")
                throw new ActivationException("The server did not approve activation.");
        }

        private static void VerifyPluginIdentity(Dictionary<string, object> result, Guid expectedPluginId)
        {
            Guid actualPluginId;
            if (!Guid.TryParse(ReadString(result, "plugin_id"), out actualPluginId) || actualPluginId == Guid.Empty)
                throw new ActivationException("The server did not identify the plugin.");
            if (actualPluginId != expectedPluginId)
                throw new ActivationException("This activation key belongs to a different plugin.");
        }

        private async Task<Dictionary<string, object>> PostAsync(
            string endpoint, object body)
        {
            try
            {
                using (var request = new HttpRequestMessage(HttpMethod.Post, new Uri(apiBase, endpoint)))
                {
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json");

                    using (var response = await http.SendAsync(request))
                    {
                        int status = (int)response.StatusCode;
                        if (!response.IsSuccessStatusCode)
                        {
                            if (status == 429) throw new ActivationException("Too many attempts. Please try again later.");
                            if (status == 409) throw new ActivationException("This plugin is registered to another device.");
                            if (status == 503) throw new ActivationException("Unable to send the activation code. Try again later.");
                            if (status == 403 && endpoint.EndsWith("/verify-otp"))
                                throw new ActivationException("Invalid or expired code. Try again or request a new code.");
                            if (status == 403) throw new ActivationException("Activation denied. Check your account, plugin and key.");
                            if (status == 400) throw new ActivationException("Check the activation key and device details.");
                            throw new ActivationException("The server could not complete activation. Please try again.");
                        }

                        // Approval requires the exact successful API envelope and a valid response body.
                        var envelope = json.Deserialize<Dictionary<string, object>>(await response.Content.ReadAsStringAsync());
                        object success;
                        if (status != 200 || envelope == null || !envelope.TryGetValue("success", out success) ||
                            !(success is bool) || !(bool)success)
                            throw new ActivationException("The server did not approve the request.");
                        return ReadObject(envelope, "data");
                    }
                }
            }
            catch (HttpRequestException)
            {
                throw new ActivationException("Could not reach ArchitectureNext securely. Check your internet connection.");
            }
            catch (TaskCanceledException)
            {
                throw new ActivationException("The request timed out. Please try again.");
            }
            catch (ArgumentException)
            {
                throw new ActivationException("The server returned an invalid response.");
            }
            catch (InvalidOperationException)
            {
                throw new ActivationException("The server returned an invalid response.");
            }
        }

        private static Dictionary<string, object> ReadObject(Dictionary<string, object> value, string name)
        {
            object result;
            if (value == null || !value.TryGetValue(name, out result) || !(result is Dictionary<string, object>))
                throw new ActivationException("The server returned an invalid response.");
            return (Dictionary<string, object>)result;
        }

        private static string ReadString(Dictionary<string, object> value, string name)
        {
            object result;
            return value.TryGetValue(name, out result) ? result as string : null;
        }

        public void Dispose() { http.Dispose(); }
    }
}
