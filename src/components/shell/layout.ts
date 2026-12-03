// One centered content column for the whole shell: the header, every route and the bottom padding
// share it, so all views stay balanced in the middle of the viewport instead of hugging the left
// edge. It widens a step on desktop to give the album / playlist grids room without stretching the
// track lists, matching the centered feel of the full-screen player modal.
export const CONTAINER = 'mx-auto w-full max-w-3xl px-4 sm:px-6 lg:max-w-4xl lg:px-8'