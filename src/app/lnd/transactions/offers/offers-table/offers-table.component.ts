import { Component, OnInit, OnDestroy, ViewChild, AfterViewInit } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Subject } from 'rxjs';
import { filter, take, takeUntil } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { faHistory, faInfoCircle } from '@fortawesome/free-solid-svg-icons';
import { MatPaginator, MatPaginatorIntl } from '@angular/material/paginator';
import { MatSort } from '@angular/material/sort';
import { MatTableDataSource } from '@angular/material/table';
import { MAT_SELECT_CONFIG } from '@angular/material/select';

import { PAGE_SIZE, PAGE_SIZE_OPTIONS, getPaginatorLabel, ScreenSizeEnum, APICallStatusEnum, AlertTypeEnum, SortOrderEnum, LND_DEFAULT_PAGE_SETTINGS, LND_PAGE_DEFS } from '../../../../shared/services/consts-enums-functions';
import { ApiCallStatusPayload } from '../../../../shared/models/apiCallsPayload';
import { ListOffers, Offer } from '../../../../shared/models/lndModels';
import { ColumnDefinition, PageSettings, TableSetting } from '../../../../shared/models/pageSettings';
import { LoggerService } from '../../../../shared/services/logger.service';
import { CommonService } from '../../../../shared/services/common.service';
import { downloadOfferQrPdf, offerQrPdfAmountText } from '../../../../shared/services/offer-qr-pdf';
import { CamelCaseWithReplacePipe } from '../../../../shared/pipes/app.pipe';

import { LNDCreateOfferComponent } from '../create-offer-modal/create-offer.component';
import { LNDOfferInformationComponent } from '../offer-information-modal/offer-information.component';
import { OFFER_STATUS, offerForDisplay } from '../offer-view';

import { RTLEffects } from '../../../../store/rtl.effects';
import { RTLState } from '../../../../store/rtl.state';
import { openAlert, openConfirmation } from '../../../../store/rtl.actions';
import { fetchOffers, setOfferDisabled } from '../../../store/lnd.actions';
import { lndPageSettings, offers } from '../../../store/lnd.selector';

// Why a node has no offers to show, in the screen's own words: the server's text is title-cased
// word by word on its way here, which mangles the option names.
export const OFFERS_UNAVAILABLE = {
  OFFERS_DISABLED: 'BOLT 12 offers are switched off on this node. To use them, start LND with protocol.bolt12-offers and db.use-native-sql, on a SQL database (SQLite or Postgres).',
  OFFERS_UNSUPPORTED: 'This node does not support BOLT 12 offers. LND 0.22.0 or later is needed.'
};

@Component({
  standalone: false,
  selector: 'rtl-lnd-offers-table',
  templateUrl: './offers-table.component.html',
  styleUrls: ['./offers-table.component.scss'],
  providers: [
    { provide: MAT_SELECT_CONFIG, useValue: { overlayPanelClass: 'rtl-select-overlay' } },
    { provide: MatPaginatorIntl, useValue: getPaginatorLabel('Offers') }
  ]
})
export class LNDOffersTableComponent implements OnInit, AfterViewInit, OnDestroy {

  @ViewChild(MatSort, { static: false }) sort: MatSort | undefined;
  @ViewChild(MatPaginator, { static: false }) paginator: MatPaginator | undefined;
  public faHistory = faHistory;
  public faInfoCircle = faInfoCircle;
  public nodePageDefs = LND_PAGE_DEFS;
  public selFilterBy = 'all';
  public colWidth = '20rem';
  public PAGE_ID = 'transactions';
  public tableSetting: TableSetting = { tableId: 'offers', recordsPerPage: PAGE_SIZE, sortBy: 'creation_date', sortOrder: SortOrderEnum.DESCENDING };
  public displayedColumns: any[] = [];
  public filterColumns: Array<{ column: string, label: string }> = [];
  public offers: any = new MatTableDataSource<Offer>([]);
  public offerJSONArr: Offer[] = [];
  // Set when the node cannot have offers; the table and the Create button give way to it.
  public unavailableMessage = '';
  public offerStatus = OFFER_STATUS;
  public pageSize = PAGE_SIZE;
  public pageSizeOptions = PAGE_SIZE_OPTIONS;
  public screenSize = '';
  public screenSizeEnum = ScreenSizeEnum;
  public errorMessage = '';
  public selFilter = '';
  public apiCallStatus: ApiCallStatusPayload | null = null;
  public apiCallStatusEnum = APICallStatusEnum;
  private unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject()];

  constructor(private logger: LoggerService, private store: Store<RTLState>, private commonService: CommonService, private rtlEffects: RTLEffects, private decimalPipe: DecimalPipe, private snackBar: MatSnackBar, private router: Router, private camelCaseWithReplace: CamelCaseWithReplacePipe) {
    this.screenSize = this.commonService.getScreenSize();
  }

  ngOnInit() {
    this.store.dispatch(fetchOffers());
    this.store.select(lndPageSettings).pipe(takeUntil(this.unSubs[0])).
      subscribe((settings: { pageSettings: PageSettings[], apiCallStatus: ApiCallStatusPayload }) => {
        const defaultSetting = LND_DEFAULT_PAGE_SETTINGS.find((page) => page.pageId === this.PAGE_ID)?.tables.find((table) => table.tableId === this.tableSetting.tableId)!;
        // Settings saved before this table existed have no entry for it.
        this.tableSetting = settings.pageSettings.find((page) => page.pageId === this.PAGE_ID)?.tables.find((table) => table.tableId === this.tableSetting.tableId) || defaultSetting;
        if (this.screenSize === ScreenSizeEnum.XS || this.screenSize === ScreenSizeEnum.SM) {
          this.displayedColumns = JSON.parse(JSON.stringify(this.tableSetting.columnSelectionSM));
        } else {
          this.displayedColumns = JSON.parse(JSON.stringify(this.tableSetting.columnSelection));
        }
        this.displayedColumns.unshift('status_dot');
        this.displayedColumns.push('actions');
        this.filterColumns = ['all', 'status'].concat(this.displayedColumns.slice(1, -1)).map((column) => ({ column: column, label: this.getLabel(column) }));
        this.pageSize = this.tableSetting.recordsPerPage ? +this.tableSetting.recordsPerPage : PAGE_SIZE;
        this.colWidth = this.displayedColumns.length ? ((this.commonService.getContainerSize().width / this.displayedColumns.length) / 14) + 'rem' : '20rem';
        this.logger.info(this.displayedColumns);
      });
    this.store.select(offers).pipe(takeUntil(this.unSubs[1])).
      subscribe((offersSelector: { listOffers: ListOffers, apiCallStatus: ApiCallStatusPayload }) => {
        this.errorMessage = '';
        this.apiCallStatus = offersSelector.apiCallStatus;
        if (this.apiCallStatus.status === APICallStatusEnum.ERROR) {
          this.errorMessage = !this.apiCallStatus.message ? '' : (typeof (this.apiCallStatus.message) === 'object') ? JSON.stringify(this.apiCallStatus.message) : this.apiCallStatus.message;
        }
        this.unavailableMessage = OFFERS_UNAVAILABLE[offersSelector.listOffers.unavailable || ''] || '';
        const now = Math.floor(Date.now() / 1000);
        this.offerJSONArr = (offersSelector.listOffers.offers || []).map((offer) => offerForDisplay(offer, now));
        if (this.sort && this.paginator && this.displayedColumns.length > 0) {
          this.loadOffersTable(this.offerJSONArr);
        }
        this.logger.info(offersSelector);
      });
  }

  ngAfterViewInit() {
    if (this.sort && this.paginator && this.displayedColumns.length > 0) {
      this.loadOffersTable(this.offerJSONArr);
    }
  }

  openCreateOfferModal() {
    this.store.dispatch(openAlert({ payload: { data: { component: LNDCreateOfferComponent } } }));
  }

  onOfferClick(selOffer: Offer) {
    this.store.dispatch(openAlert({ payload: { data: { offer: selOffer, newlyAdded: false, component: LNDOfferInformationComponent } } }));
  }

  // The Invoices tab, showing the invoices this offer was paid with: each carries the offer's hash.
  onViewPayments(selOffer: Offer) {
    this.router.navigateByUrl('/lnd/transactions/invoices', { state: { filterColumn: 'all', filterValue: selOffer.offer_hash } });
  }

  onCopyOffer(payload: string) {
    this.snackBar.open('Offer copied.');
    this.logger.info('Copied Text: ' + payload);
  }

  // Disabling stops payments, so it is confirmed first; enabling is not.
  onDisableOffer(selOffer: Offer) {
    this.store.dispatch(openConfirmation({
      payload: {
        data: {
          type: AlertTypeEnum.CONFIRM,
          alertTitle: 'Disable Offer',
          titleMessage: 'Disabling Offer: ' + (selOffer.description || selOffer.offer_hash),
          warningMessage: 'A disabled offer gives payers no new invoice and takes no payment, also for an invoice it has already issued. It can be enabled again.',
          noBtnText: 'Cancel',
          yesBtnText: 'Disable'
        }
      }
    }));
    this.rtlEffects.closeConfirm.pipe(take(1), filter((confirmRes) => !!confirmRes)).subscribe(() => {
      this.store.dispatch(setOfferDisabled({ payload: { offerHash: selOffer.offer_hash!, disabled: true } }));
    });
  }

  onEnableOffer(selOffer: Offer) {
    this.store.dispatch(setOfferDisabled({ payload: { offerHash: selOffer.offer_hash!, disabled: false } }));
  }

  onPrintOffer(selOffer: Offer) {
    downloadOfferQrPdf({
      header: '',
      description: selOffer.description || '',
      offer: selOffer.offer!,
      amountText: offerQrPdfAmountText(selOffer.amount_sat ? this.decimalPipe.transform(selOffer.amount_sat) : null)
    }, 'Offer-' + (selOffer.description || selOffer.offer_hash));
  }

  applyFilter() {
    this.offers.filter = this.selFilter.trim().toLowerCase();
  }

  getLabel(column: string) {
    const returnColumn: ColumnDefinition = this.nodePageDefs[this.PAGE_ID][this.tableSetting.tableId].allowedColumns.find((col) => col.column === column);
    return returnColumn ? returnColumn.label ? returnColumn.label : this.camelCaseWithReplace.transform(returnColumn.column, '_') : this.commonService.titleCase(column);
  }

  setFilterPredicate() {
    this.offers.filterPredicate = (rowData: Offer, fltr: string) => {
      let rowToFilter = '';
      switch (this.selFilterBy) {
        case 'all':
          rowToFilter = JSON.stringify(rowData).toLowerCase();
          break;

        case 'status':
          rowToFilter = (rowData.status || '').toLowerCase();
          break;

        case 'blinded':
          rowToFilter = rowData.blinded ? 'yes' : 'no';
          break;

        default:
          rowToFilter = (rowData[this.selFilterBy] === undefined || rowData[this.selFilterBy] === null) ? '' : rowData[this.selFilterBy].toString().toLowerCase();
          break;
      }
      return (this.selFilterBy === 'status' || this.selFilterBy === 'blinded') ? rowToFilter.indexOf(fltr) === 0 : rowToFilter.includes(fltr);
    };
  }

  loadOffersTable(offrs: Offer[]) {
    this.offers = new MatTableDataSource<Offer>([...(offrs || [])]);
    this.offers.sort = this.sort;
    this.offers.sortingDataAccessor = (data: any, sortHeaderId: string) => ((data[sortHeaderId] && isNaN(data[sortHeaderId])) ? data[sortHeaderId].toLocaleLowerCase() : data[sortHeaderId] ? +data[sortHeaderId] : null);
    this.offers.paginator = this.paginator;
    this.setFilterPredicate();
    this.applyFilter();
  }

  ngOnDestroy() {
    this.unSubs.forEach((completeSub) => {
      completeSub.next(<any>null);
      completeSub.complete();
    });
  }

}
