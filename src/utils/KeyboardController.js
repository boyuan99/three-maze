export class KeyboardController {
    // Aborting signal removes the listeners
    constructor(renderer, { signal } = {}) {
        this.keyMap = {};
        this.isJumping = false;

        document.addEventListener('pointerlockchange', () => {
            if (document.pointerLockElement === renderer.domElement) {
                document.addEventListener('keydown', this.onDocumentKey, { signal });
                document.addEventListener('keyup', this.onDocumentKey, { signal });
            } else {
                document.removeEventListener('keydown', this.onDocumentKey);
                document.removeEventListener('keyup', this.onDocumentKey);
            }
        }, { signal });
    }

    onDocumentKey = (event) => {
        this.keyMap[event.code] = event.type === 'keydown';
    };
}
