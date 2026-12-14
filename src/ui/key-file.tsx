export function KeyFile({ compare = false }: { compare?: boolean }) {
  return (
    <div>
      <label for="key-file">
        {compare ? 'Check your downloaded .txt file (optional)' : 'Or choose your saved .txt file'}
      </label>
      <input type="file" id="key-file" accept=".txt" aria-describedby="key-file-help" />
      <small id="key-file-help">
        {compare && 'This only compares the file with your new key. '}
        The file stays on this device.
      </small>
      <p role="status" id="key-file-result"></p>
    </div>
  )
}
