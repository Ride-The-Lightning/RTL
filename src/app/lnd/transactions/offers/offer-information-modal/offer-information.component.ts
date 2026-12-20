import { Component, OnInit, Inject } from '@angular/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { faReceipt } from '@fortawesome/free-solid-svg-icons';

import { LoggerService } from '../../../../shared/services/logger.service';
import { CommonService } from '../../../../shared/services/common.service';
import { LNDOfferInformation } from '../../../../shared/models/alertData';
import { Offer } from '../../../../shared/models/lndModels';
import { ScreenSizeEnum } from '../../../../shared/services/consts-enums-functions';
import { offerForDisplay } from '../offer-view';

@Component({
  standalone: false,
  selector: 'rtl-lnd-offer-information',
  templateUrl: './offer-information.component.html',
  styleUrls: ['./offer-information.component.scss']
})
export class LNDOfferInformationComponent implements OnInit {

  public faReceipt = faReceipt;
  public showAdvanced = false;
  public newlyAdded = false;
  public offer: Offer = {};
  public qrWidth = 240;
  public screenSize = '';
  public screenSizeEnum = ScreenSizeEnum;

  constructor(public dialogRef: MatDialogRef<LNDOfferInformationComponent>, @Inject(MAT_DIALOG_DATA) public data: LNDOfferInformation, private logger: LoggerService, private commonService: CommonService, private snackBar: MatSnackBar) { }

  ngOnInit() {
    this.offer = offerForDisplay(this.data.offer || {}, Math.floor(Date.now() / 1000));
    this.newlyAdded = !!this.data.newlyAdded;
    this.screenSize = this.commonService.getScreenSize();
    if (this.screenSize === ScreenSizeEnum.XS) {
      this.qrWidth = 220;
    }
  }

  onClose() {
    this.dialogRef.close(false);
  }

  onShowAdvanced() {
    this.showAdvanced = !this.showAdvanced;
  }

  onCopyOffer(payload: string) {
    this.snackBar.open('Offer copied.');
    this.logger.info('Copied Text: ' + payload);
  }

}
