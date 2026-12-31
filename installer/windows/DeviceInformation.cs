using System;
using System.Management;

namespace ArchitectureNext.Installer
{
    public sealed class DeviceInformation
    {
        public string Id { get; private set; }
        public string Name { get; private set; }
        public string OperatingSystem { get; private set; }

        public static DeviceInformation Read()
        {
            string hardwareUuid = QueryValue("Win32_ComputerSystemProduct", "UUID");
            Guid parsed;
            if (!Guid.TryParse(hardwareUuid, out parsed) || parsed == Guid.Empty ||
                parsed == new Guid("ffffffff-ffff-ffff-ffff-ffffffffffff"))
            {
                throw new ActivationException("This computer does not provide a valid hardware UUID.");
            }

            string os = QueryValue("Win32_OperatingSystem", "Caption");
            if (String.IsNullOrWhiteSpace(os)) os = Environment.OSVersion.VersionString;

            return new DeviceInformation
            {
                Id = parsed.ToString("D").ToUpperInvariant(),
                Name = Limit(Environment.MachineName),
                OperatingSystem = Limit(os)
            };
        }

        private static string QueryValue(string className, string property)
        {
            try
            {
                using (var searcher = new ManagementObjectSearcher("SELECT " + property + " FROM " + className))
                using (var results = searcher.Get())
                {
                    foreach (ManagementObject item in results)
                    {
                        using (item) { return Convert.ToString(item[property]); }
                    }
                }
            }
            catch (ManagementException) { }
            catch (UnauthorizedAccessException) { }
            return null;
        }

        private static string Limit(string value)
        {
            value = value.Trim();
            return value.Length > 120 ? value.Substring(0, 120) : value;
        }
    }
}
