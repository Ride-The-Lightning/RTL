import { Component, OnInit, Input } from '@angular/core';
import { LoopQuote } from '../../../../models/loopModels';
import { getLoopOutPrepayRoutingFee } from '../../../../services/consts-enums-functions';

@Component({
  standalone: false,
  selector: 'rtl-loop-quote',
  templateUrl: './loop-quote.component.html',
  styleUrls: ['./loop-quote.component.scss']
})
export class LoopQuoteComponent implements OnInit {

  @Input() quote: LoopQuote = {};
  @Input() termCaption = '';
  @Input() showPanel = true;
  @Input() panelExpanded = false;
  public flgShowPanel = false;

  constructor() { }

  get prepayRoutingFee() {
    return getLoopOutPrepayRoutingFee(this.quote?.prepay_amt_sat, this.quote?.off_chain_swap_routing_fee_percentage);
  }

  ngOnInit() {
    setTimeout(() => {
      this.flgShowPanel = true;
    }, 1200);
  }

}
