// One centered content column for the whole shell: the header, every route and the bottom padding
// share it, so all views stay balanced in the middle of the viewport instead of hugging the left
// edge. It widens a step on desktop to give the album / playlist grids room without stretching the
// track lists, matching the centered feel of the full-screen player modal.
export const CONTAINER = 'mx-auto w-full max-w-3xl px-4 sm:px-6 lg:max-w-4xl lg:px-8'
// Chat is a two-pane workspace (list + thread), so it gets a wider desktop column than the
// centered reading column used by the rest of the shell. Mobile keeps the same compact padding.
export const CHAT_CONTAINER = 'mx-auto w-full max-w-3xl px-4 sm:px-6 md:max-w-5xl lg:max-w-6xl xl:max-w-[1440px] lg:px-8 xl:px-10'
