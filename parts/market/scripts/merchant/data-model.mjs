export class MerchantData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const f = foundry.data.fields;
    return {
      greeting: new f.StringField({ initial: "" }),
      location: new f.StringField({ initial: "" }),
      notes: new f.StringField({ initial: "" }),
      open: new f.BooleanField({ initial: true }),
      blackMarket: new f.BooleanField({ initial: false }),
      priceFactor: new f.NumberField({ initial: 1, min: 0, nullable: false }),
      buysFromPlayers: new f.BooleanField({ initial: true }),
      buyFactor: new f.NumberField({ initial: 0.25, min: 0, nullable: false }),
      unlimitedMoney: new f.BooleanField({ initial: true }),
      money: new f.NumberField({ initial: 0, min: 0, integer: true, nullable: false }),
      haggle: new f.BooleanField({ initial: false }),
      haggleMax: new f.NumberField({ initial: 15, min: 0, nullable: false }),
      premierBonus: new f.BooleanField({ initial: false }),
      tiers: new f.ArrayField(new f.ObjectField()),
      reputation: new f.ObjectField(),
      spendPerPoint: new f.NumberField({ initial: 1000, min: 0, nullable: false }),
      purchases: new f.ObjectField(),
      history: new f.ArrayField(new f.ObjectField()),
      restockOnProgress: new f.BooleanField({ initial: true }),
      specials: new f.ArrayField(new f.StringField()),
      specialsCount: new f.NumberField({ initial: 3, min: 0, integer: true, nullable: false }),
      specialDiscount: new f.NumberField({ initial: 0, min: 0, max: 100, nullable: false }),
      creditTerm: new f.NumberField({ initial: 1, min: 0, integer: true, nullable: false }),
      orderDeposit: new f.NumberField({ initial: 100, min: 0, max: 100, integer: true, nullable: false }),
      orders: new f.ArrayField(new f.ObjectField()),
      lottery: new f.BooleanField({ initial: false }),
      stallOwner: new f.StringField({ initial: "" }),
      pokemon: new f.ArrayField(new f.ObjectField()),
      ailments: new f.ArrayField(new f.ObjectField())
    };
  }
}
