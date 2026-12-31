using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ArchitectureNext.Installer
{
    public sealed class ActivationForm : Form
    {
        private readonly ActivationClient client;
        private readonly Guid pluginId;
        private readonly TextBox activationKey = new TextBox();
        private readonly Label subtitle = new Label();
        private readonly Label status = new Label();
        private readonly Button verify = new Button();
        private readonly Button cancel = new Button();
        private bool busy;

        public ActivationForm(ActivationClient client, Guid pluginId)
        {
            this.client = client;
            this.pluginId = pluginId;
            Text = "ArchitectureNext Plugin Activation";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(480, 340);
            MinimumSize = new Size(480, 370);
            Font = new Font("Segoe UI", 10F);
            BackColor = Color.White;
            ForeColor = Color.FromArgb(31, 41, 55);

            var header = new Label
            {
                Text = "Activate your plugin",
                Font = new Font("Segoe UI", 20F, FontStyle.Bold),
                ForeColor = Color.FromArgb(41, 67, 152),
                Dock = DockStyle.Fill,
                TextAlign = ContentAlignment.MiddleLeft
            };
            subtitle.Text = "Enter the activation key from your student dashboard.";
            subtitle.AutoSize = true;
            subtitle.ForeColor = Color.FromArgb(100, 116, 139);
            subtitle.Dock = DockStyle.Fill;

            var layout = new TableLayoutPanel
            {
                ColumnCount = 1,
                RowCount = 6,
                Dock = DockStyle.Fill,
                Padding = new Padding(24),
                AutoScroll = true
            };
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 45F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 45F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 24F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 35F));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 48F));
            layout.Controls.Add(header, 0, 0);
            layout.Controls.Add(subtitle, 0, 1);
            AddField(layout, "Activation key", activationKey, 2);
            activationKey.CharacterCasing = CharacterCasing.Upper;
            activationKey.MaxLength = 100;
            status.Dock = DockStyle.Fill;
            status.Text = "An internet connection is required for activation.";
            status.TextAlign = ContentAlignment.MiddleLeft;
            status.ForeColor = Color.FromArgb(100, 116, 139);
            layout.Controls.Add(status, 0, 4);

            var buttons = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                FlowDirection = FlowDirection.RightToLeft,
                WrapContents = false
            };
            verify.Text = "Activate & Install";
            verify.Size = new Size(150, 36);
            verify.FlatStyle = FlatStyle.Flat;
            verify.FlatAppearance.BorderSize = 0;
            verify.BackColor = Color.FromArgb(41, 67, 152);
            verify.ForeColor = Color.White;
            cancel.Text = "Cancel";
            cancel.Size = new Size(85, 36);
            cancel.DialogResult = DialogResult.Cancel;
            buttons.Controls.Add(verify);
            buttons.Controls.Add(cancel);
            layout.Controls.Add(buttons, 0, 5);
            Controls.Add(layout);

            AcceptButton = verify;
            CancelButton = cancel;
            verify.Click += VerifyClicked;
            FormClosing += delegate(object sender, FormClosingEventArgs args)
            {
                if (busy) args.Cancel = true;
            };
        }

        private static void AddField(TableLayoutPanel layout, string label, TextBox input, int row)
        {
            layout.Controls.Add(new Label { Text = label, Dock = DockStyle.Fill }, 0, row);
            input.Dock = DockStyle.Fill;
            input.AccessibleName = label;
            layout.Controls.Add(input, 0, row + 1);
        }

        private async void VerifyClicked(object sender, EventArgs args)
        {
            if (String.IsNullOrWhiteSpace(activationKey.Text))
            {
                ShowStatus("Enter your activation key.", true);
                return;
            }

            busy = true;
            SetEnabled(false);
            ShowStatus("Checking your activation key and device...", false);
            try
            {
                var device = await Task.Run(() => DeviceInformation.Read());
                await client.ActivateAsync(pluginId, activationKey.Text, device);
                activationKey.Clear();
                busy = false;
                DialogResult = DialogResult.OK;
                Close();
            }
            catch (ActivationException error)
            {
                ShowStatus(error.Message, true);
            }
            catch (Exception)
            {
                ShowStatus("Activation could not be completed. Please try again.", true);
            }
            finally
            {
                busy = false;
                if (!IsDisposed)
                {
                    SetEnabled(true);
                    activationKey.Focus();
                }
            }
        }

        private void SetEnabled(bool enabled)
        {
            activationKey.Enabled = enabled;
            verify.Enabled = enabled;
            cancel.Enabled = enabled;
        }

        private void ShowStatus(string message, bool error)
        {
            status.Text = message;
            status.ForeColor = error ? Color.FromArgb(185, 28, 28) : Color.FromArgb(71, 85, 105);
        }
    }
}
