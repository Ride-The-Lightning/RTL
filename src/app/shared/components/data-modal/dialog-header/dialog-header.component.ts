import { Component, EventEmitter, Input, Output } from '@angular/core';
import { IconDefinition } from '@fortawesome/free-solid-svg-icons';

@Component({
  standalone: false,
  selector: 'rtl-dialog-header',
  templateUrl: './dialog-header.component.html',
  styleUrls: ['./dialog-header.component.scss']
})
export class DialogHeaderComponent {

  @Input() icon: IconDefinition | null = null;
  @Input() closeTabindex: number | null = null;
  @Output() readonly closed = new EventEmitter<void>();

}
