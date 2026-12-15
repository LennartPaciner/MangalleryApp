import { Directive, EventEmitter, Output } from '@angular/core';

const MIDDLE_BUTTON = 1;

/** Mittelklick wie im Browser: `(appMiddleClick)` feuert beim Klick mit der mittleren Maustaste.
 *  Das automatische Scrollen, das diese Taste sonst startet, wird unterdrückt. */
@Directive({
  selector: '[appMiddleClick]',
  host: {
    '(mousedown)': 'onMouseDown($event)',
    '(auxclick)': 'onAuxClick($event)',
  },
})
export class MiddleClickDirective {
  @Output() readonly appMiddleClick = new EventEmitter<MouseEvent>();

  onMouseDown(event: MouseEvent): void {
    if (event.button === MIDDLE_BUTTON) event.preventDefault();
  }

  onAuxClick(event: MouseEvent): void {
    if (event.button !== MIDDLE_BUTTON) return;
    event.preventDefault();
    this.appMiddleClick.emit(event);
  }
}
