import { Component, OnInit, OnDestroy } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { NgForm } from '@angular/forms';
import { MatDialogRef } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { Actions } from '@ngrx/effects';
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';

import { Node } from '../../../../shared/models/RTLconfig';
import { SaveOffer } from '../../../../shared/models/lndModels';
import { CommonService } from '../../../../shared/services/common.service';
import { APICallStatusEnum, CurrencyUnitEnum, CURRENCY_UNIT_FORMATS, LNDActions } from '../../../../shared/services/consts-enums-functions';
import { RTLState } from '../../../../store/rtl.state';
import { rootSelectedNode } from '../../../../store/rtl.selector';
import { saveNewOffer } from '../../../store/lnd.actions';

export const DAY_SECONDS = 24 * 60 * 60;
export const MAX_OFFER_DESCRIPTION_LENGTH = 500;

@Component({
  standalone: false,
  selector: 'rtl-lnd-create-offer',
  templateUrl: './create-offer.component.html',
  styleUrls: ['./create-offer.component.scss']
})
export class LNDCreateOfferComponent implements OnInit, OnDestroy {

  public faExclamationTriangle = faExclamationTriangle;
  public maxDescriptionLength = MAX_OFFER_DESCRIPTION_LENGTH;
  public selNode: Node | null = null;
  public description = '';
  public offerValue: number | null = null;
  public offerValueHint = '';
  public expiryDays: number | null = null;
  // Off: the offer has no quantity. On: the payer may buy up to maxItems in one payment, or any
  // number when that is left blank.
  public multipleItems = false;
  public maxItems: number | null = null;
  // On: the offer does not name this node (LND's default). Off: it carries the node's ID.
  public blindedPath = true;
  public offerError = '';
  private unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject()];

  constructor(public dialogRef: MatDialogRef<LNDCreateOfferComponent>, private store: Store<RTLState>, private decimalPipe: DecimalPipe, private commonService: CommonService, private actions: Actions) { }

  ngOnInit() {
    this.store.select(rootSelectedNode).pipe(takeUntil(this.unSubs[0])).subscribe((nodeSettings: Node | null) => {
      this.selNode = nodeSettings;
    });
    this.actions.pipe(takeUntil(this.unSubs[1]), filter((action) => action.type === LNDActions.UPDATE_API_CALL_STATUS_LND)).
      subscribe((action: any) => {
        if (action.payload.action === 'SaveNewOffer') {
          if (action.payload.status === APICallStatusEnum.ERROR) {
            this.offerError = action.payload.message;
          }
          if (action.payload.status === APICallStatusEnum.COMPLETED) {
            this.dialogRef.close();
          }
        }
      });
  }

  // What is wrong with the form as filled, or '' when it can be sent. Each message is also shown
  // under its field.
  validationError(): string {
    const positiveWholeNumber = (value: number | null) => value === null || (Number.isInteger(value) && value >= 1);
    if (!positiveWholeNumber(this.offerValue)) { return 'Amount must be a positive number.'; }
    if (this.offerValue !== null && (this.description || '').trim() === '') { return 'Description is required when an amount is set.'; }
    if (!positiveWholeNumber(this.expiryDays)) { return 'Expiry must be a positive number.'; }
    if (this.multipleItems && !positiveWholeNumber(this.maxItems)) { return 'Maximum Items must be a positive number.'; }
    return '';
  }

  // The request for the form as filled: only what was set is sent.
  buildOffer(nowSeconds: number): SaveOffer {
    const offer: SaveOffer = {};
    const description = (this.description || '').trim();
    if (description !== '') { offer.description = description; }
    if (this.offerValue !== null) { offer.amountMsat = this.offerValue * 1000; }
    if (this.expiryDays !== null) { offer.absoluteExpiry = nowSeconds + (this.expiryDays * DAY_SECONDS); }
    // To the node, a maximum quantity of 0 is an offer with quantities and no limit.
    if (this.multipleItems) { offer.quantityMax = this.maxItems === null ? 0 : this.maxItems; }
    if (!this.blindedPath) { offer.publicNodeId = true; }
    return offer;
  }

  onAddOffer(form?: NgForm) {
    this.offerError = '';
    if (this.validationError() !== '') {
      // The fields show their own errors once touched.
      form?.control.markAllAsTouched();
      return;
    }
    this.store.dispatch(saveNewOffer({ payload: this.buildOffer(Math.floor(Date.now() / 1000)) }));
  }

  onMultipleItemsChange() {
    if (!this.multipleItems) { this.maxItems = null; }
  }

  resetData(form?: NgForm) {
    this.description = '';
    this.offerValue = null;
    this.offerValueHint = '';
    this.expiryDays = null;
    this.multipleItems = false;
    this.maxItems = null;
    this.blindedPath = true;
    this.offerError = '';
    // Also clears the touched state, so no field error is left showing.
    form?.resetForm({ description: '', offerValue: null, expiryDays: null, multipleItems: false, blindedPath: true });
  }

  onOfferValueChange() {
    this.offerValueHint = '';
    if (this.selNode && this.selNode.settings.fiatConversion && this.offerValue && this.offerValue > 99) {
      this.commonService.convertCurrency(this.offerValue, CurrencyUnitEnum.SATS, CurrencyUnitEnum.OTHER, (this.selNode.settings.currencyUnits && this.selNode.settings.currencyUnits.length > 2 ? this.selNode.settings.currencyUnits[2] : ''), this.selNode.settings.fiatConversion).
        pipe(takeUntil(this.unSubs[2])).
        subscribe({
          next: (data) => {
            this.offerValueHint = '= ' + this.decimalPipe.transform(data.OTHER, CURRENCY_UNIT_FORMATS.OTHER) + ' ' + data.unit;
          }, error: (err) => {
            this.offerValueHint = 'Conversion Error: ' + err;
          }
        });
    }
  }

  ngOnDestroy() {
    this.unSubs.forEach((completeSub) => {
      completeSub.next(<any>null);
      completeSub.complete();
    });
  }

}
