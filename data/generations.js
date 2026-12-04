(self.TS=self.TS||{}).generations=[
  {family:"claude",id:"claude-1",label:"Claude (tokenizer before 4.7)",match:["^anthropic/claude-(opus|sonnet|haiku)-4\\.[0-6](\\b|$)","^anthropic/claude-(opus|sonnet)-4$","^anthropic/claude-[0-3]"]},
  {family:"claude",id:"claude-2",label:"Claude (tokenizer from 4.7 on)",newest:true,match:["^anthropic/"]}
];
