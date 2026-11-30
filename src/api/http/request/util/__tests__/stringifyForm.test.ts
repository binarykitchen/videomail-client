import stringifyForm from "../stringifyForm";

// Every expected string below is what superagent sent for the same data.
describe("stringifyForm", () => {
  const VIDEOMAIL = {
    key: "k1",
    recipients: { to: ["x@example.com", "y@example.com"] },
    people: [{ name: "Aroha" }, { name: "Mere" }],
  };

  it("uses bracket keys for objects, repeated keys for arrays and bare keys for null", () => {
    expect(
      stringifyForm({
        how: ["writing", "sign_language"],
        nothing: null,
        videomail: VIDEOMAIL,
      }),
    ).toBe(
      "how=writing&how=sign_language&nothing&videomail%5Bkey%5D=k1" +
        "&videomail%5Brecipients%5D%5Bto%5D=x%40example.com" +
        "&videomail%5Brecipients%5D%5Bto%5D=y%40example.com" +
        "&videomail%5Bpeople%5D%5Bname%5D=Aroha&videomail%5Bpeople%5D%5Bname%5D=Mere",
    );
  });

  it("escapes spaces and !'()* like qs, but keeps the tilde", () => {
    expect(stringifyForm({ subject: "Hi & bye = 100% !'()*~ + #" })).toBe(
      "subject=Hi%20%26%20bye%20%3D%20100%25%20%21%27%28%29%2A~%20%2B%20%23",
    );
  });

  it("writes dates as ISO strings and leaves out undefined values and empty arrays", () => {
    expect(
      stringifyForm({
        when: new Date(Date.UTC(2026, 10, 30, 1, 2, 3)),
        missing: undefined,
        list: [],
        empty: "",
        yes: true,
        count: 1.5,
      }),
    ).toBe("when=2026-11-30T01%3A02%3A03.000Z&empty=&yes=true&count=1.5");
  });

  it("encodes Unicode as UTF-8", () => {
    expect(stringifyForm({ value: "ü 🤟" })).toBe("value=%C3%BC%20%F0%9F%A4%9F");
  });
});
