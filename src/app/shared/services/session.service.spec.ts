import { SessionService } from './session.service';

// Each SessionService stands for one tab. The tabs of a test page share one sessionStorage, so
// a tab's token is what the receiving tab wrote there.
describe('SessionService', () => {
  const tabs: SessionService[] = [];
  const openTab = () => {
    const tab = new SessionService();
    tabs.push(tab);
    return tab;
  };
  const delivered = () => new Promise((resolve) => { setTimeout(resolve, 50); });

  beforeEach(() => sessionStorage.clear());

  afterEach(() => {
    tabs.splice(0).forEach((tab) => tab.ngOnDestroy());
    sessionStorage.clear();
  });

  it('hands a shared token to the other logged-in tabs of the browser', async () => {
    const changingTab = openTab();
    const otherTab = openTab();
    otherTab.setItem('token', 'old-token');
    changingTab.shareToken('new-token');
    await delivered();
    expect(otherTab.getItem('token')).toBe('new-token');
  });

  it('clears the reset still due in a tab that takes a shared token', async () => {
    const changingTab = openTab();
    const otherTab = openTab();
    otherTab.setItem('token', 'old-token');
    otherTab.setItem('defaultPassword', true);
    changingTab.shareToken('new-token');
    await delivered();
    expect(otherTab.getItem('defaultPassword')).toBe('false');
  });

  it('tells a tab that was waiting for the password change that it was made', async () => {
    const changingTab = openTab();
    const waitingTab = openTab();
    waitingTab.setItem('token', 'limited-token');
    waitingTab.setItem('defaultPassword', true);
    let told = 0;
    const sub = waitingTab.passwordChangeCompleted().subscribe(() => {
      // By then the tab holds the new token, so what it fetches next is fetched with it.
      expect(waitingTab.getItem('token')).toBe('new-token');
      expect(waitingTab.getItem('defaultPassword')).toBe('false');
      told = told + 1;
    });
    changingTab.shareToken('new-token');
    await delivered();
    expect(told).toBe(1);
    sub.unsubscribe();
  });

  it('does not tell a tab that had no password change due', async () => {
    const changingTab = openTab();
    const otherTab = openTab();
    otherTab.setItem('token', 'old-token');
    let told = 0;
    const sub = otherTab.passwordChangeCompleted().subscribe(() => { told = told + 1; });
    changingTab.shareToken('new-token');
    await delivered();
    expect(told).toBe(0);
    sub.unsubscribe();
  });

  it('does not log in a tab that has no token', async () => {
    const changingTab = openTab();
    openTab();
    changingTab.shareToken('new-token');
    await delivered();
    expect(sessionStorage.getItem('token')).toBeNull();
  });
});
