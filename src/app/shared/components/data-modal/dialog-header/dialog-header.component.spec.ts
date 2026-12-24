import { Component } from '@angular/core';
import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { faReceipt } from '@fortawesome/free-solid-svg-icons';

import { SharedModule } from '../../../shared.module';
import { mockMatDialogRef } from '../../../test-helpers/mock-services';

@Component({
  standalone: false,
  selector: 'rtl-dialog-header-host',
  template: `<rtl-dialog-header id="handled" [icon]="icon" [closeTabindex]="3" (closed)="closedCount = closedCount + 1">Channel Information<button rtlDialogHeaderAction>?</button></rtl-dialog-header>
    <rtl-dialog-header id="unhandled">Send Payment</rtl-dialog-header>`
})
class DialogHeaderHostComponent {

  public icon = faReceipt;
  public closedCount = 0;

}

describe('DialogHeaderComponent', () => {
  let fixture: ComponentFixture<DialogHeaderHostComponent>;
  let handled: HTMLElement;
  let unhandled: HTMLElement;
  let dialogRef: MatDialogRef<any>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [DialogHeaderHostComponent],
      imports: [SharedModule],
      providers: [{ provide: MatDialogRef, useClass: mockMatDialogRef }]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(DialogHeaderHostComponent);
    fixture.detectChanges();
    handled = fixture.nativeElement.querySelector('#handled');
    unhandled = fixture.nativeElement.querySelector('#unhandled');
    dialogRef = TestBed.inject(MatDialogRef);
    spyOn(dialogRef, 'close');
  });

  it('should show the title in the header', () => {
    expect(handled.querySelector('.modal-info-header .page-title')?.textContent?.trim()).toBe('Channel Information');
    expect(unhandled.querySelector('.modal-info-header .page-title')?.textContent?.trim()).toBe('Send Payment');
  });

  it('should show an icon only when one is given', () => {
    expect(handled.querySelector('fa-icon.page-title-img')).not.toBeNull();
    expect(unhandled.querySelector('fa-icon')).toBeNull();
  });

  it('should put the given tab index on the close button', () => {
    expect(handled.querySelector('button.btn-close-x:last-child')?.getAttribute('tabindex')).toBe('3');
    expect(unhandled.querySelector('button.btn-close-x')?.hasAttribute('tabindex')).toBeFalse();
  });

  it('should place an action before the close button', () => {
    const buttons = Array.from(handled.querySelectorAll('button')).map((button) => button.textContent?.trim());
    expect(buttons).toEqual(['?', 'X']);
  });

  it('should hand the close to the dialog that listens for it', () => {
    (handled.querySelector('button:last-child') as HTMLButtonElement).click();
    expect(fixture.componentInstance.closedCount).toBe(1);
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('should close the dialog with false when nothing listens', () => {
    (unhandled.querySelector('button.btn-close-x') as HTMLButtonElement).click();
    expect(dialogRef.close).toHaveBeenCalledOnceWith(false);
    expect(fixture.componentInstance.closedCount).toBe(0);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
