// Componentes base del sistema de diseño (Docs/18). Los módulos importan desde aquí.
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from './Button.js';
export { Card, type CardProps, type CardVariant } from './Card.js';
export {
  ConnectionIndicator,
  type ConnectionIndicatorProps,
  type ConnectionStatus,
} from './ConnectionIndicator.js';
export { cx } from './cx.js';
export {
  Badge,
  Field,
  Select,
  Switch,
  TextArea,
  TextInput,
  type BadgeTone,
  type FieldProps,
  type SelectProps,
  type SwitchProps,
  type TextAreaProps,
  type TextInputProps,
} from './Field.js';
export { applyKey, type KeypadKey, type KeypadOptions } from './keypad.js';
export { Modal, type ModalProps } from './Modal.js';
export { NumericKeypad, type NumericKeypadProps } from './NumericKeypad.js';
export {
  NumberInput,
  NumberStepper,
  parseIntInRange,
  type NumberInputProps,
  type NumberStepperProps,
} from './NumberInput.js';
export { compressImage, fitInside, imageFromHtml, imageFromTransfer, isImage } from './image.js';
export { ImagePicker, type ImagePickerProps } from './ImagePicker.js';
export {
  elapsedLabel,
  elapsedLevel,
  elapsedMinutes,
  useNow,
  type ElapsedLevel,
} from './elapsed.js';
