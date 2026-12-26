// The ways of walking that are compared. `calm` is what ClientBody.calm gets: false for the walker of main, else {style}.

export const WAYS = {
    main: { title: 'the usual walk', calm: false },
    calm: { title: 'the calm walk', calm: { how: { diary: true } } },
    weaver: { title: 'the weaver', calm: { style: 'weaver' } },
};
