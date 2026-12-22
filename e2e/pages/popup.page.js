export class PopupPage {
  constructor(page) {
    this.page = page;
    this.root = page.locator("html");
    this.title = page.locator(".title");
    this.statusPill = page.locator("#status-pill");
    this.unsupportedNotice = page.getByText("Cannot capture on this page");
    this.enableBtn = page.getByRole("button", { name: "Enable on this site" });
    this.disableBtn = page.getByRole("button", { name: "Disable on this site" });
    this.consoleTab = page.getByRole("tab", { name: /Console/ });
    this.networkTab = page.getByRole("tab", { name: /Network/ });
    this.consolePanel = page.getByRole("tabpanel", { name: /Console/ });
    this.networkPanel = page.getByRole("tabpanel", { name: /Network/ });
    this.cards = page.getByRole("listitem");
    this.expandableCards = page.getByTitle("Click to expand / collapse");
    this.copyReportBtn = page.getByRole("button", { name: "Copy Report" });
    this.copiedBtn = page.getByRole("button", { name: "Copied" });
    this.markdownBtn = page.getByRole("button", { name: "Markdown" });
    this.jiraBtn = page.getByRole("button", { name: "Jira Wiki" });
    this.themeToggle = page.getByRole("switch", { name: "Toggle light theme" });
    this.clearBtn = page.getByRole("button", { name: "Clear" });
    this.screenshotBtn = page.getByRole("button", { name: "Screenshot" });
  }

  copyCurlBtn(scope = this.page) {
    return scope.getByRole("button", { name: "Copy cURL" });
  }

  async openConsole() {
    await this.consoleTab.click();
  }

  async openNetwork() {
    await this.networkTab.click();
  }

  async copyReport() {
    await this.copyReportBtn.click();
  }

  async copyCurl(scope = this.page) {
    await this.copyCurlBtn(scope).click();
  }

  async selectFormat(name) {
    await (name === "Jira Wiki" ? this.jiraBtn : this.markdownBtn).click();
  }

  async toggleTheme() {
    await this.themeToggle.click();
  }

  async clear() {
    await this.clearBtn.click();
  }

  async triggerScreenshot() {
    await this.screenshotBtn.click();
  }

  async lastCopied() {
    return this.page.evaluate(() => window.__copied.at(-1));
  }
}
