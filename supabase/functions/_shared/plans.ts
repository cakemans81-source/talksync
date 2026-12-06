export type ServerTimePassPlan = {
  id: 'pass_2h' | 'pass_6h' | 'pass_15h';
  name: string;
  seconds: number;
  priceKrw: number;
};

export const SERVER_TIME_PASS_PLANS: Record<string, ServerTimePassPlan> = {
  pass_2h: {
    id: 'pass_2h',
    name: 'TalkSync 2시간 이용권',
    seconds: 7200,
    priceKrw: 9900,
  },
  pass_6h: {
    id: 'pass_6h',
    name: 'TalkSync 6시간 이용권',
    seconds: 21600,
    priceKrw: 24900,
  },
  pass_15h: {
    id: 'pass_15h',
    name: 'TalkSync 15시간 이용권',
    seconds: 54000,
    priceKrw: 49900,
  },
};
