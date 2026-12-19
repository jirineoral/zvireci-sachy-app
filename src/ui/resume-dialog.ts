/**
 * Offered once at the start when the last visit ended in the middle of a game: continue it
 * or begin a new one. Modal, no Escape (a choice is made); resolves true = `Pokračovat`.
 */
export function promptResume(dialog: HTMLDialogElement, summary: string): Promise<boolean> {
  return new Promise((resolve) => {
    const title = document.createElement('p');
    title.className = 'resume-title';
    title.textContent = 'Máš rozehranou partii';
    const text = document.createElement('p');
    text.className = 'resume-text';
    text.textContent = summary;
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'resume-yes';
    yes.textContent = 'Pokračovat';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'resume-no';
    no.textContent = 'Nová hra';
    const row = document.createElement('div');
    row.className = 'resume-buttons';
    row.append(yes, no);
    dialog.replaceChildren(title, text, row);

    let answer = true;
    const onCancel = (event: Event): void => event.preventDefault(); // Escape does not decide
    const onClose = (): void => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
      dialog.replaceChildren();
      resolve(answer);
    };
    yes.addEventListener('click', () => {
      answer = true;
      dialog.close();
    });
    no.addEventListener('click', () => {
      answer = false;
      dialog.close();
    });
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
    yes.focus();
  });
}
